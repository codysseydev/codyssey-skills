<?php

declare(strict_types=1);

// The PHPStan rules of the Kanon checks that spaze/phpstan-disallowed-calls cannot express. Change them in
// kanon/kanon-compile/rules/phpstan-rules.php; kanon-compile writes the copies in projects.
//
// The neon lists this file under `includes` and registers the classes as services, so they need no Composer autoload
// entry. PHPStan reads an included PHP file as config and may read it several times in one run: the classes are
// declared once, and the file returns an empty config.

namespace Kanon\PHPStan;

use PhpParser\Comment;
use PhpParser\Node;
use PhpParser\Node\Expr\Array_;
use PhpParser\Node\Expr\ArrowFunction;
use PhpParser\Node\Expr\Assign;
use PhpParser\Node\Expr\AssignOp;
use PhpParser\Node\Expr\AssignRef;
use PhpParser\Node\Expr\CallLike;
use PhpParser\Node\Expr\Closure;
use PhpParser\Node\Expr\ConstFetch;
use PhpParser\Node\Expr\MethodCall;
use PhpParser\Node\Expr\New_;
use PhpParser\Node\Expr\StaticCall;
use PhpParser\Node\Expr\Variable;
use PhpParser\Node\Identifier;
use PhpParser\Node\Name;
use PhpParser\Node\Scalar\String_;
use PhpParser\Node\Stmt\Class_;
use PhpParser\Node\Stmt\Enum_;
use PhpParser\Node\Stmt\EnumCase;
use PhpParser\Node\Stmt\Foreach_;
use PhpParser\Node\Stmt\Nop;
use PhpParser\Node\Stmt\Trait_;
use PhpParser\NodeTraverser;
use PhpParser\NodeVisitor;
use PhpParser\NodeVisitorAbstract;
use PHPStan\Analyser\Scope;
use PHPStan\Node\ClassPropertyNode;
use PHPStan\Node\InClassMethodNode;
use PHPStan\Node\InClassNode;
use PHPStan\Node\MethodReturnStatementsNode;
use PHPStan\Node\ReturnStatement;
use PHPStan\Reflection\AttributeReflection;
use PHPStan\Reflection\ClassReflection;
use PHPStan\Reflection\ExtendedMethodReflection;
use PHPStan\Rules\IdentifierRuleError;
use PHPStan\Rules\Rule;
use PHPStan\Rules\RuleErrorBuilder;
use PHPStan\Type\NeverType;
use PHPStan\Type\ObjectType;
use PHPStan\Type\Type;
use PHPStan\Type\TypeCombinator;
use PHPStan\Type\UnionType;

if (! class_exists(KanonRule::class, false)) {
    /**
     * @template TNode of Node
     *
     * @implements Rule<TNode>
     */
    abstract class KanonRule implements Rule
    {
        public function __construct(private readonly string $identifier, private readonly string $message) {}

        /** What was found, then the rule text: the shape the disallowed-calls messages have. */
        protected function error(string $found, int $line): IdentifierRuleError
        {
            return RuleErrorBuilder::message("{$found} {$this->message}")->identifier($this->identifier)->line($line)->build();
        }

        /**
         * Whether the class name without its namespace matches one of the patterns, as PHPArkitect's HaveNameMatching.
         *
         * @param list<string> $patterns
         */
        protected static function named(ClassReflection $class, array $patterns): bool
        {
            $name = $class->getNativeReflection()->getShortName();

            return ! $class->isAnonymous() && array_any($patterns, static fn (string $pattern): bool => fnmatch($pattern, $name, FNM_NOESCAPE));
        }

        /** A method the framework can route to: public, not static, and no magic method but __invoke(). */
        protected static function isAction(ExtendedMethodReflection $method): bool
        {
            $name = strtolower($method->getName());

            return $method->isPublic() && ! $method->isStatic() && ($name === '__invoke' || ! str_starts_with($name, '__'));
        }

        /**
         * @param list<AttributeReflection> $attributes
         *
         * @return list<AttributeReflection>
         */
        protected static function attributes(array $attributes, string $class): array
        {
            return array_values(array_filter($attributes, static fn (AttributeReflection $a): bool => self::isA($a->getName(), $class)));
        }

        /** Whether the class is `ancestor` or a subclass of it. */
        protected static function isA(string $class, string $ancestor): bool
        {
            return (new ObjectType($ancestor))->isSuperTypeOf(new ObjectType($class))->yes();
        }

        /**
         * The text of a constant string argument, null when the argument is absent or null, false when it cannot be read.
         * A subclass of the attribute `base` may set the argument in a constructor of its own, so an absent one is not read.
         */
        protected static function text(AttributeReflection $attribute, string $argument, string $base): string|false|null
        {
            $type = $attribute->getArgumentTypes()[$argument] ?? null;
            if ($type === null) {
                $class = (new ObjectType($attribute->getName()))->getClassReflection();
                if ($class?->hasConstructor() && strcasecmp($class->getConstructor()->getDeclaringClass()->getName(), $base) !== 0) {
                    return false;
                }
            }
            if ($type === null || $type->isNull()->yes()) {
                return null;
            }
            $strings = $type->getConstantStrings();

            return count($strings) === 1 ? $strings[0]->getValue() : false;
        }

        /**
         * Every node of the statements for which `match` answers true. Closures, arrow functions and nested classes are not
         * entered, because what they hold runs somewhere else.
         *
         * @param array<Node> $stmts
         * @param callable(Node): bool $match
         *
         * @return list<Node>
         */
        protected static function find(array $stmts, callable $match): array
        {
            $visitor = new class($match) extends NodeVisitorAbstract {
                /** @var list<Node> */
                public array $found = [];

                /** @param callable(Node): bool $match */
                public function __construct(private $match) {}

                public function enterNode(Node $node)
                {
                    if ($node instanceof Closure || $node instanceof ArrowFunction || $node instanceof Class_) {
                        return NodeVisitor::DONT_TRAVERSE_CHILDREN;
                    }
                    if (($this->match)($node)) {
                        $this->found[] = $node;
                    }

                    return null;
                }
            };
            (new NodeTraverser($visitor))->traverse($stmts);

            return $visitor->found;
        }

        /**
         * The `save()` calls on `$variable` in the statements, none when the variable is assigned in them: it may no longer
         * be the model that came in.
         *
         * @param array<Node> $stmts
         *
         * @return list<Node>
         */
        protected static function saveCalls(array $stmts, string $variable): array
        {
            $is = static fn (mixed $node): bool => $node instanceof Variable && $node->name === $variable;
            $assigned = self::find($stmts, static fn (Node $node): bool => (($node instanceof Assign || $node instanceof AssignRef || $node instanceof AssignOp) && $is($node->var))
                || ($node instanceof Foreach_ && ($is($node->valueVar) || $is($node->keyVar))));

            return $assigned !== [] ? [] : self::find($stmts, static fn (Node $node): bool => $node instanceof MethodCall && $is($node->var)
                && $node->name instanceof Identifier && strcasecmp($node->name->name, 'save') === 0);
        }

        /** The Eloquent model events, in lower case. */
        protected const MODEL_EVENTS = ['retrieved', 'creating', 'created', 'updating', 'updated', 'saving', 'saved', 'deleting', 'deleted',
            'trashed', 'forcedeleting', 'forcedeleted', 'restoring', 'restored', 'replicating'];

        /** The line of a method the class body declares, otherwise (a trait or a parent declares it) the line of the class. */
        protected static function lineOf(InClassNode $node, string $method): int
        {
            $class = $node->getOriginalNode();

            return ($class->getMethod($method) ?? $class)->getStartLine();
        }
    }

    /**
     * A subclass of `class` declares the property, or promotes it in its constructor. With `promotedOnly` just the latter.
     *
     * @extends KanonRule<ClassPropertyNode>
     */
    final class ForbiddenPropertyRule extends KanonRule
    {
        public function __construct(
            string $identifier,
            string $message,
            private readonly string $class,
            private readonly string $property,
            private readonly bool $promotedOnly = false,
        ) {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return ClassPropertyNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            if ($node->getName() !== $this->property || ($this->promotedOnly && ! $node->isPromoted()) || ! $class->isSubclassOf($this->class)) {
                return [];
            }

            return [$this->error("{$class->getDisplayName()} declares \${$this->property}.", $node->getStartLine())];
        }
    }

    /**
     * The code declares a trait.
     *
     * @extends KanonRule<Trait_>
     */
    final class ForbiddenTraitRule extends KanonRule
    {
        public function getNodeType(): string
        {
            return Trait_::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            return [$this->error("Trait {$node->namespacedName} is declared.", $node->getStartLine())];
        }
    }

    /**
     * One demand on an enum: `backed`, `upper_case` (its case names) or `no_suffix` (its name does not end in Enum).
     *
     * @extends KanonRule<Enum_>
     */
    final class EnumRule extends KanonRule
    {
        public function __construct(string $identifier, string $message, private readonly string $demand)
        {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return Enum_::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $enum = "Enum {$node->namespacedName}";
            $found = match ($this->demand) {
                'backed' => $node->scalarType === null ? ["{$enum} is not backed." => $node->getStartLine()] : [],
                'no_suffix' => str_ends_with((string) $node->name, 'Enum') ? ["{$enum} ends in Enum." => $node->getStartLine()] : [],
                'upper_case' => self::otherCases($enum, $node),
                default => throw new \InvalidArgumentException("Unknown demand {$this->demand}."),
            };

            return array_map($this->error(...), array_keys($found), array_values($found));
        }

        /** @return array<string, int> */
        private static function otherCases(string $enum, Enum_ $node): array
        {
            $found = [];
            foreach ($node->stmts as $case) {
                if ($case instanceof EnumCase && preg_match('/^[A-Z_][A-Z0-9_]*$/D', (string) $case->name) !== 1) {
                    $found["{$enum} has the case {$case->name}."] = $case->getStartLine();
                }
            }

            return $found;
        }
    }

    /**
     * A subclass of `class` does not declare the method in its own body.
     *
     * @extends KanonRule<InClassNode>
     */
    final class OwnMethodRule extends KanonRule
    {
        public function __construct(string $identifier, string $message, private readonly string $class, private readonly string $method)
        {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return InClassNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            if (! $class->isSubclassOf($this->class) || $node->getOriginalNode()->getMethod($this->method) !== null) {
                return [];
            }

            return [$this->error("{$class->getDisplayName()} does not declare {$this->method}() itself.", $node->getStartLine())];
        }
    }

    /**
     * Any class, enum or interface declares the static method.
     *
     * @extends KanonRule<InClassMethodNode>
     */
    final class ForbiddenStaticMethodRule extends KanonRule
    {
        public function __construct(string $identifier, string $message, private readonly string $method)
        {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return InClassMethodNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $method = $node->getMethodReflection();
            if (! $method->isStatic() || strcasecmp($method->getName(), $this->method) !== 0) {
                return [];
            }

            return [$this->error("{$node->getClassReflection()->getDisplayName()} declares static {$method->getName()}().", $node->getStartLine())];
        }
    }

    /**
     * A class with a matching name declares a method besides its constructor. A class that carries `unlessAttribute` is left
     * out, and so are the methods the interface `unlessRequiredBy` declares, on a class that implements it.
     *
     * @extends KanonRule<InClassMethodNode>
     */
    final class ConstructorOnlyRule extends KanonRule
    {
        /** @param list<string> $classes */
        public function __construct(
            string $identifier,
            string $message,
            private readonly array $classes,
            private readonly ?string $unlessAttribute = null,
            private readonly ?string $unlessRequiredBy = null,
        ) {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return InClassMethodNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            $method = $node->getMethodReflection()->getName();
            if (strcasecmp($method, '__construct') === 0 || ! $class->isClass() || ! self::named($class, $this->classes)) {
                return [];
            }
            if ($this->unlessAttribute !== null && self::attributes($class->getAttributes(), $this->unlessAttribute) !== []) {
                return [];
            }
            if ($this->unlessRequiredBy !== null && $class->getAncestorWithClassName($this->unlessRequiredBy)?->hasNativeMethod($method)) {
                return [];
            }

            return [$this->error("{$class->getDisplayName()} declares {$method}().", $node->getStartLine())];
        }
    }

    /**
     * A parameter of a class with a matching name has a native type that names `type` or a subclass, also in a nullable or a
     * union. `method` is `actions` (every method the framework can route to) or one method name. A parameter that carries
     * `unlessAttribute` is left out, unless that is the attribute `butNotAttribute`.
     *
     * @extends KanonRule<InClassMethodNode>
     */
    final class ParameterTypeRule extends KanonRule
    {
        /** @param list<string> $classes */
        public function __construct(
            string $identifier,
            string $message,
            private readonly array $classes,
            private readonly string $method,
            private readonly string $type,
            private readonly ?string $unlessAttribute = null,
            private readonly ?string $butNotAttribute = null,
        ) {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return InClassMethodNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            $method = $node->getMethodReflection();
            $selected = $this->method === 'actions' ? self::isAction($method) : strcasecmp($method->getName(), $this->method) === 0;
            if (! $selected || ! $class->isClass() || ! self::named($class, $this->classes)) {
                return [];
            }
            $errors = [];
            foreach ($method->getOnlyVariant()->getParameters() as $i => $parameter) {
                $attributes = $parameter->getAttributes();
                if ($this->unlessAttribute !== null && self::attributes($attributes, $this->unlessAttribute) !== []
                    && ($this->butNotAttribute === null || self::attributes($attributes, $this->butNotAttribute) === [])) {
                    continue;
                }
                foreach ($parameter->getNativeType()->getReferencedClasses() as $name) {
                    if (self::isA($name, $this->type)) {
                        $line = ($node->getOriginalNode()->params[$i] ?? $node)->getStartLine();
                        $errors[] = $this->error("{$class->getDisplayName()}::{$method->getName()}() takes \${$parameter->getName()} as {$name}.", $line);
                    }
                }
            }

            return $errors;
        }
    }

    /**
     * An action of a class with a matching name returns an array, by its native type or its PHPDoc, also in a nullable or a union.
     *
     * @extends KanonRule<InClassMethodNode>
     */
    final class ArrayReturnRule extends KanonRule
    {
        /** @param list<string> $classes */
        public function __construct(string $identifier, string $message, private readonly array $classes)
        {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return InClassMethodNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            $method = $node->getMethodReflection();
            if (! self::isAction($method) || ! $class->isClass() || ! self::named($class, $this->classes)) {
                return [];
            }
            $type = $method->getOnlyVariant()->getReturnType();
            $types = $type instanceof UnionType ? $type->getTypes() : [$type];
            if (! array_any($types, static fn (Type $part): bool => $part->isArray()->yes())) {
                return [];
            }

            return [$this->error("{$class->getDisplayName()}::{$method->getName()}() returns an array.", $node->getStartLine())];
        }
    }

    /**
     * A message handler, a class with #[AsMessageHandler] on itself or on a method, has other public methods than __invoke(),
     * inherited ones included. The constructor does not count, nor do the methods the interface `unlessRequiredBy` declares, on
     * a class that implements it. A handler whose attributes all name `exceptBus`, or a bus that cannot be read, is left out.
     *
     * @extends KanonRule<InClassNode>
     */
    final class HandlerMethodsRule extends KanonRule
    {
        public function __construct(
            string $identifier,
            string $message,
            private readonly string $attribute,
            private readonly string $exceptBus,
            private readonly ?string $unlessRequiredBy = null,
        ) {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return InClassNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            $required = $this->unlessRequiredBy === null ? null : $class->getAncestorWithClassName($this->unlessRequiredBy);
            $attributes = $class->getAttributes();
            $public = [];
            foreach ($class->getNativeReflection()->getMethods() as $native) {
                $method = $class->getNativeMethod($native->getName());
                array_push($attributes, ...$method->getAttributes());
                if ($method->isPublic() && strcasecmp($method->getName(), '__construct') !== 0 && ! $required?->hasNativeMethod($method->getName())) {
                    $public[] = $method->getName();
                }
            }
            $handles = array_any(
                self::attributes($attributes, $this->attribute),
                fn (AttributeReflection $a): bool => ! in_array(self::text($a, 'bus', $this->attribute), [$this->exceptBus, false], true),
            );
            if (! $handles || array_map(strtolower(...), $public) === ['__invoke']) {
                return [];
            }
            $list = $public === [] ? 'none' : implode(', ', array_map(static fn (string $name): string => "{$name}()", $public));
            $missing = in_array('__invoke', array_map(strtolower(...), $public), true) ? '' : " {$class->getDisplayName()} has no __invoke().";

            return [$this->error("The public methods of {$class->getDisplayName()} are: {$list}.{$missing}", $node->getStartLine())];
        }
    }

    /**
     * __invoke() of a handler on `bus` does not return what the bus asks for: `class` (a class or an interface, not
     * nullable) or `void`. Reads the native return type. A class that implements `unlessImplements` is left out.
     *
     * @extends KanonRule<InClassNode>
     */
    final class HandlerReturnRule extends KanonRule
    {
        public function __construct(
            string $identifier,
            string $message,
            private readonly string $attribute,
            private readonly string $bus,
            private readonly string $returns,
            private readonly ?string $unlessImplements = null,
        ) {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return InClassNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            if (! $class->hasNativeMethod('__invoke') || ($this->unlessImplements !== null && $class->implementsInterface($this->unlessImplements))) {
                return [];
            }
            $method = $class->getNativeMethod('__invoke');
            $attributes = self::attributes([...$class->getAttributes(), ...$method->getAttributes()], $this->attribute);
            if (! array_any($attributes, fn (AttributeReflection $a): bool => self::text($a, 'bus', $this->attribute) === $this->bus)) {
                return [];
            }
            $type = $method->getOnlyVariant()->getNativeReturnType();
            $right = match ($this->returns) {
                'class' => $type->isObject()->yes() && $type->getObjectClassNames() !== [],
                'void' => $type->isVoid()->yes(),
                default => throw new \InvalidArgumentException("Unknown return {$this->returns}."),
            };
            if ($right) {
                return [];
            }
            $wanted = $this->returns === 'void' ? 'is not void' : 'is not a class';

            return [$this->error("The return type of {$class->getDisplayName()}::__invoke() on {$this->bus} {$wanted}.", self::lineOf($node, '__invoke'))];
        }
    }

    /**
     * One demand on a route attribute: `named` (it has a name) or `segments` (the name has three segments or one). Reads the
     * route as Symfony loads it: with routes on methods, the attribute on the class only gives a prefix. A name that cannot be
     * read is left out.
     *
     * @extends KanonRule<InClassNode>
     */
    final class RouteNameRule extends KanonRule
    {
        public function __construct(string $identifier, string $message, private readonly string $attribute, private readonly string $demand)
        {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return InClassNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            if (! $class->isClass() || $class->isAbstract()) {
                return [];
            }
            $onClass = self::attributes($class->getAttributes(), $this->attribute);
            $errors = [];
            $onMethods = false;
            foreach ($class->getNativeReflection()->getMethods() as $native) {
                foreach (self::attributes($class->getNativeMethod($native->getName())->getAttributes(), $this->attribute) as $route) {
                    $onMethods = true;
                    $prefix = $onClass === [] ? '' : (self::text($onClass[0], 'name', $this->attribute) ?? '');
                    $errors[] = $this->check($route, $prefix, "{$class->getDisplayName()}::{$native->getName()}()", self::lineOf($node, $native->getName()));
                }
            }
            if (! $onMethods) {
                foreach ($onClass as $route) {
                    $errors[] = $this->check($route, '', $class->getDisplayName(), $node->getStartLine());
                }
            }

            return array_values(array_filter($errors));
        }

        private function check(AttributeReflection $route, string|false $prefix, string $where, int $line): ?IdentifierRuleError
        {
            $name = self::text($route, 'name', $this->attribute);
            $found = match ($this->demand) {
                'named' => $name === null ? 'has no name' : null,
                'segments' => is_string($name) && $prefix !== false && preg_match('/^[\w-]+(\.[\w-]+\.[\w-]+)?$/D', $prefix.$name) !== 1
                    ? "is named {$prefix}{$name}" : null,
                default => throw new \InvalidArgumentException("Unknown demand {$this->demand}."),
            };

            return $found === null ? null : $this->error("The route of {$where} {$found}.", $line);
        }
    }

    /**
     * A subclass of `class` declares `method` in its own body, and the body is empty. A missing or an inherited method is not
     * read. With `commentCounts` a body that holds only a comment is an intended gap, if the comment has words of its own: a
     * bare marker and the stock "Reverse the migrations." do not.
     *
     * @extends KanonRule<InClassNode>
     */
    final class EmptyMethodRule extends KanonRule
    {
        public function __construct(
            string $identifier,
            string $message,
            private readonly string $class,
            private readonly string $method,
            private readonly bool $commentCounts = false,
        ) {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return InClassNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            $method = $node->getOriginalNode()->getMethod($this->method);
            if ($method === null || $method->stmts === null || ! $class->isClass() || $class->isAbstract() || ! $class->isSubclassOf($this->class)) {
                return [];
            }
            $comments = $method->getComments();
            foreach ($method->stmts as $stmt) {
                if (! $stmt instanceof Nop) {
                    return [];
                }
                array_push($comments, ...$stmt->getComments());
            }
            if ($this->commentCounts && array_any($comments, static fn (Comment $comment): bool => self::hasWords($comment))) {
                return [];
            }

            return [$this->error("{$class->getDisplayName()} declares an empty {$this->method}().", $method->getStartLine())];
        }

        /** Words of its own: not empty, not the stock line, not a doc tag other than @todo, not a TODO, not commented-out code. */
        private static function hasWords(Comment $comment): bool
        {
            $lines = [];
            foreach (preg_split('~\R~', $comment->getText()) ?: [] as $line) {
                $line = trim((string) preg_replace(['~^\s*(/\*+|//+|#+|\*+(?!/))~', '~\*+/\s*$~'], '', $line));
                if ($line !== '' && preg_match('/^@(?!todo)/i', $line) !== 1) {
                    $lines[] = $line;
                }
            }
            $text = implode(' ', $lines);
            if ($text === '' || preg_match('/^(Reverse the migrations\.?|[@\s-]*(todo|fixme|xxx)\b.*)$/i', $text) === 1) {
                return false;
            }

            return ! array_all($lines, static fn (string $line): bool => preg_match('/^(\$\w|\w+::|\w+\(|return\b|[{}()\[\];])/', $line) === 1);
        }
    }

    /**
     * A public method of a subclass of `class` has no native return type, and every return statement gives a value that is
     * certainly a `relation`. Reads the type PHPStan infers for the returned expression.
     *
     * @extends KanonRule<MethodReturnStatementsNode>
     */
    final class RelationReturnTypeRule extends KanonRule
    {
        public function __construct(string $identifier, string $message, private readonly string $class, private readonly string $relation)
        {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return MethodReturnStatementsNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            $method = $node->getMethodReflection();
            if ($node->hasNativeReturnTypehint() || $node->isGenerator() || ! $method->isPublic() || $method->isStatic() || ! $class->isSubclassOf($this->class)) {
                return [];
            }
            $returns = $node->getReturnStatements();
            $relation = new ObjectType($this->relation);
            $allRelations = $returns !== [] && ! array_any($returns, static function (ReturnStatement $return) use ($relation): bool {
                $value = $return->getReturnNode()->expr;
                if ($value === null) {
                    return true;
                }
                $type = $return->getScope()->getType($value);

                return $type instanceof NeverType || ! $relation->isSuperTypeOf($type)->yes();
            });

            return $allRelations
                ? [$this->error("{$class->getDisplayName()}::{$method->getName()}() returns a relation and has no return type.", $node->getClassMethod()->getStartLine())]
                : [];
        }
    }

    /**
     * A call of `method` on an Eloquent model, builder or relation takes `validated()` of a form request or a validator, or
     * `all()` or `input()` of a request, as its array, or spreads it into one. Only a call with no arguments, written in the
     * call itself. A nullable receiver counts as its non-null type.
     *
     * @extends KanonRule<CallLike>
     */
    final class ValidatedIntoWriteRule extends KanonRule
    {
        private const TARGETS = [
            'Illuminate\Database\Eloquent\Model',
            'Illuminate\Database\Eloquent\Builder',
            'Illuminate\Database\Eloquent\Relations\Relation',
        ];

        /** The call that hands over input without naming a key, by the classes it is read from. */
        private const SOURCES = [
            'validated' => [
                'Illuminate\Foundation\Http\FormRequest',
                'Illuminate\Validation\Validator',
                'Illuminate\Contracts\Validation\Validator',
            ],
            'all' => ['Illuminate\Http\Request'],
            'input' => ['Illuminate\Http\Request'],
        ];

        public function __construct(string $identifier, string $message, private readonly string $method)
        {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return CallLike::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            if (! ($node instanceof MethodCall || $node instanceof StaticCall) || ! $node->name instanceof Identifier || strcasecmp($node->name->name, $this->method) !== 0) {
                return [];
            }
            $receiver = $node instanceof MethodCall ? TypeCombinator::removeNull($scope->getType($node->var)) : ($node->class instanceof Name ? new ObjectType($scope->resolveName($node->class)) : null);
            if ($receiver === null || ! self::isOneOf(self::TARGETS, $receiver)) {
                return [];
            }
            foreach ($node->getArgs() as $arg) {
                if (self::validated($arg->value, $scope)) {
                    return [$this->error("{$this->method}() takes validated().", $node->getStartLine())];
                }
            }

            return [];
        }

        private static function validated(Node $value, Scope $scope): bool
        {
            if ($value instanceof Array_) {
                return array_any($value->items, static fn ($item): bool => $item->unpack && self::validated($item->value, $scope));
            }

            if (! $value instanceof MethodCall || ! $value->name instanceof Identifier || $value->getArgs() !== []) {
                return false;
            }
            $classes = self::SOURCES[strtolower($value->name->name)] ?? null;

            return $classes !== null && self::isOneOf($classes, TypeCombinator::removeNull($scope->getType($value->var)));
        }

        /** @param list<string> $classes */
        private static function isOneOf(array $classes, Type $type): bool
        {
            return ! $type instanceof NeverType && array_any($classes, static fn (string $class): bool => (new ObjectType($class))->isSuperTypeOf($type)->yes());
        }
    }

    /**
     * A call of `middleware()` or `new Middleware()` has an argument, or an element of an array argument, that is one string
     * literal starting with `prefix`. A string built with a constant, or a constant itself, is not read.
     *
     * @extends KanonRule<CallLike>
     */
    final class MiddlewareLiteralRule extends KanonRule
    {
        public function __construct(string $identifier, string $message, private readonly string $prefix)
        {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return CallLike::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $takes = match (true) {
                $node instanceof MethodCall, $node instanceof StaticCall => $node->name instanceof Identifier && strcasecmp($node->name->name, 'middleware') === 0,
                $node instanceof New_ => $node->class instanceof Name && strcasecmp($scope->resolveName($node->class), 'Illuminate\Routing\Controllers\Middleware') === 0,
                default => false,
            };
            if (! $takes) {
                return [];
            }
            $errors = [];
            foreach ($node->getArgs() as $arg) {
                $values = $arg->value instanceof Array_ ? array_map(static fn ($item) => $item?->value, $arg->value->items) : [$arg->value];
                foreach ($values as $value) {
                    if ($value instanceof String_ && str_starts_with($value->value, $this->prefix)) {
                        $errors[] = $this->error("The middleware \"{$value->value}\" is written as a string literal.", $value->getStartLine());
                    }
                }
            }

            return $errors;
        }
    }

    /**
     * A concrete subclass of `class` ends up with a `property` that is not null, declared in its own body or inherited, also
     * from a trait. A class that gets `method` from outside `vendorNamespace` is left out, because that method decides.
     *
     * @extends KanonRule<InClassNode>
     */
    final class DefaultPropertyRule extends KanonRule
    {
        public function __construct(
            string $identifier,
            string $message,
            private readonly string $class,
            private readonly string $property,
            private readonly string $method,
            private readonly string $vendorNamespace,
        ) {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return InClassNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            if (! $class->isClass() || $class->isAbstract() || $class->isAnonymous() || ! $class->isSubclassOf($this->class) || ! $class->getNativeReflection()->hasProperty($this->property)) {
                return [];
            }
            if ($class->hasNativeMethod($this->method) && ! str_starts_with($class->getNativeMethod($this->method)->getDeclaringClass()->getName(), $this->vendorNamespace)) {
                return [];
            }
            $default = $class->getNativeReflection()->getProperty($this->property)->getBetterReflection()->getDefaultValueExpression();
            if ($default === null || ($default instanceof ConstFetch && strcasecmp($default->name->toString(), 'null') === 0)) {
                return [];
            }

            return [$this->error("{$class->getDisplayName()} does not set \${$this->property} to null.", $node->getStartLine())];
        }
    }

    /**
     * A method of a class named like `classes` that is named as an Eloquent model event and whose first parameter is declared as
     * a `model` calls `save()` on it, the model that triggered the event. Nothing is read when the method assigns to that variable.
     *
     * @extends KanonRule<InClassMethodNode>
     */
    final class ObserverSaveRule extends KanonRule
    {
        /** @param list<string> $classes */
        public function __construct(string $identifier, string $message, private readonly array $classes, private readonly string $model)
        {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return InClassMethodNode::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $node->getClassReflection();
            $method = $node->getOriginalNode();
            if (! $class->isClass() || ! self::named($class, $this->classes) || ! $method->isPublic() || ! in_array(strtolower($method->name->name), self::MODEL_EVENTS, true)) {
                return [];
            }
            $parameters = $node->getMethodReflection()->getOnlyVariant()->getParameters();
            if (! isset($parameters[0]) || ! (new ObjectType($this->model))->isSuperTypeOf($parameters[0]->getNativeType())->yes()) {
                return [];
            }
            $model = $method->params[0]->var ?? null;
            if (! $model instanceof Variable || ! is_string($model->name)) {
                return [];
            }

            return array_map(
                fn (Node $call): IdentifierRuleError => $this->error("{$class->getDisplayName()}::{$method->name->name}() calls save() on \${$model->name}.", $call->getStartLine()),
                self::saveCalls($method->stmts ?? [], $model->name),
            );
        }
    }

    /**
     * A model event registered with `Model::saving(function ($model) { ... })` or another event name, on a subclass of
     * `class`, calls `save()` on the first parameter of its closure or arrow function. Nothing is read when it assigns to that variable.
     *
     * @extends KanonRule<StaticCall>
     */
    final class ModelEventSaveRule extends KanonRule
    {
        public function __construct(string $identifier, string $message, private readonly string $class)
        {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return StaticCall::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            if (! $node->name instanceof Identifier || ! $node->class instanceof Name || ! in_array(strtolower($node->name->name), self::MODEL_EVENTS, true)
                || ! (new ObjectType($this->class))->isSuperTypeOf(new ObjectType($scope->resolveName($node->class)))->yes()) {
                return [];
            }
            $callback = ($node->getArgs()[0] ?? null)?->value;
            $model = $callback instanceof Closure || $callback instanceof ArrowFunction ? ($callback->params[0]->var ?? null) : null;
            if (! ($callback instanceof Closure || $callback instanceof ArrowFunction) || ! $model instanceof Variable || ! is_string($model->name)) {
                return [];
            }

            return array_map(
                fn (Node $call): IdentifierRuleError => $this->error("The {$node->name->name} callback calls save() on \${$model->name}.", $call->getStartLine()),
                self::saveCalls($callback instanceof Closure ? $callback->stmts : [$callback->expr], $model->name),
            );
        }
    }

    /**
     * `flush()` on an object manager inside a method with a Doctrine lifecycle attribute (`demand` is `lifecycle`), or anywhere
     * in a class with `#[AsEntityListener]` (`demand` is `listener`). The attributes are read by name, so a listener that is
     * registered in a config file is not found.
     *
     * @extends KanonRule<MethodCall>
     */
    final class FlushInCallbackRule extends KanonRule
    {
        private const LIFECYCLE = ['PrePersist', 'PostPersist', 'PreUpdate', 'PostUpdate', 'PreRemove', 'PostRemove', 'PostLoad', 'PreFlush'];

        public function __construct(string $identifier, string $message, private readonly string $demand)
        {
            parent::__construct($identifier, $message);
        }

        public function getNodeType(): string
        {
            return MethodCall::class;
        }

        public function processNode(Node $node, Scope $scope): array
        {
            $class = $scope->getClassReflection();
            $method = $scope->getFunction();
            if (! $node->name instanceof Identifier || strcasecmp($node->name->name, 'flush') !== 0 || $class === null || $method === null) {
                return [];
            }
            $receiver = $scope->getType($node->var);
            if ($receiver instanceof NeverType || ! (new ObjectType('Doctrine\Persistence\ObjectManager'))->isSuperTypeOf($receiver)->yes()) {
                return [];
            }
            $names = match ($this->demand) {
                'lifecycle' => array_map(static fn (AttributeReflection $a): string => $a->getName(), $method->getAttributes()),
                'listener' => array_map(static fn (AttributeReflection $a): string => $a->getName(), $class->getAttributes()),
                default => throw new \InvalidArgumentException("Unknown demand {$this->demand}."),
            };
            $wanted = $this->demand === 'lifecycle'
                ? array_map(static fn (string $name): string => "Doctrine\\ORM\\Mapping\\{$name}", self::LIFECYCLE)
                : ['Doctrine\Bundle\DoctrineBundle\Attribute\AsEntityListener'];
            if (! array_any($names, static fn (string $name): bool => in_array(strtolower($name), array_map(strtolower(...), $wanted), true))) {
                return [];
            }
            $where = $this->demand === 'lifecycle' ? "the lifecycle callback {$class->getDisplayName()}::{$method->getName()}()" : "the entity listener {$class->getDisplayName()}";

            return [$this->error("flush() is called in {$where}.", $node->getStartLine())];
        }
    }
}

return [];

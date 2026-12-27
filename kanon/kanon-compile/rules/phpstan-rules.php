<?php

declare(strict_types=1);

// The PHPStan rules of the Kanon checks that spaze/phpstan-disallowed-calls cannot express. The source is
// kanon/kanon-compile/rules/phpstan-rules.php; the file next to a generated Kanon neon is a copy. Do not edit the copy.
//
// The neon lists this file under `includes` and registers the classes as services, so they need no Composer autoload
// entry. PHPStan reads an included PHP file as config and may read it several times in one run: the classes are
// declared once, and the file returns an empty config.

namespace Kanon\PHPStan;

use PhpParser\Node;
use PhpParser\Node\Stmt\Enum_;
use PhpParser\Node\Stmt\EnumCase;
use PhpParser\Node\Stmt\Trait_;
use PHPStan\Analyser\Scope;
use PHPStan\Node\ClassPropertyNode;
use PHPStan\Node\InClassMethodNode;
use PHPStan\Node\InClassNode;
use PHPStan\Reflection\AttributeReflection;
use PHPStan\Reflection\ClassReflection;
use PHPStan\Reflection\ExtendedMethodReflection;
use PHPStan\Rules\IdentifierRuleError;
use PHPStan\Rules\Rule;
use PHPStan\Rules\RuleErrorBuilder;
use PHPStan\Type\ObjectType;
use PHPStan\Type\Type;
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

            return [$this->error("The public methods of {$class->getDisplayName()} are: {$list}.", $node->getStartLine())];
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
}

return [];

<?php

// Shells of the Symfony and PSR classes the PHPStan proofs resolve. Loaded by `prove` only, never emitted.
//
// Each shell copies the signature, parent, interfaces, constants, attribute targets and docblock generics of the
// Symfony 8.0 (psr/container master, symfony/service-contracts 3.6) source. Members no proof reads are left out.
//
// Psr\Container\ContainerInterface       SYM-001, SYM-005 (PHP-001 reads the same stub).
// Symfony ServiceLocator, AutowireLocator SYM-005 (the good example's closed locator). ServiceLocator implements
//   ServiceCollectionInterface, which extends ServiceProviderInterface, which extends the PSR interface; Autowire
//   is the parent of AutowireLocator, declared without its constructor because AutowireLocator does not call it here.
// HttpFoundation Request, Response, JsonResponse   SYM-060 (status 403), SYM-039, SYM-004.
// Validator ValidatorInterface            SYM-039 (validate() returns ConstraintViolationListInterface; the
//   interface omits its MetadataFactoryInterface parent and the other members, which no proof reads).
// HttpKernel WithHttpStatus, Messenger AsMessageHandler, Routing Route, Security IsGranted and CurrentUser,
// HttpKernel MapRequestPayload and MapQueryString   the attribute names the examples of SYM-059, SYM-060,
// SYM-061, SYM-039 and SYM-069 carry. MapRequestPayload, MapQueryString and CurrentUser extend ValueResolver.
// FrameworkBundle AbstractController      the non-readonly parent a readonly controller cannot extend.
// FrameworkBundle KernelTestCase          SYM-111, SYM-116 (the parent of the test classes; it extends the PHPUnit TestCase in
//   laravel.php).

namespace Psr\Container {
    interface ContainerInterface
    {
        /**
         * @return mixed
         */
        public function get(string $id);

        public function has(string $id): bool;
    }
}

namespace Symfony\Contracts\Service {
    use Psr\Container\ContainerInterface;

    /**
     * @template-covariant T of mixed
     */
    interface ServiceProviderInterface extends ContainerInterface
    {
        /**
         * @return T
         */
        public function get(string $id): mixed;

        public function has(string $id): bool;

        /**
         * @return array<string, string>
         */
        public function getProvidedServices(): array;
    }

    /**
     * @template-covariant T of mixed
     *
     * @extends ServiceProviderInterface<T>
     * @extends \IteratorAggregate<string, T>
     */
    interface ServiceCollectionInterface extends ServiceProviderInterface, \Countable, \IteratorAggregate {}

    interface ServiceSubscriberInterface
    {
        public static function getSubscribedServices(): array;
    }
}

namespace Symfony\Component\DependencyInjection {
    use Symfony\Contracts\Service\ServiceCollectionInterface;

    /**
     * @template-covariant T of mixed
     *
     * @implements ServiceCollectionInterface<T>
     */
    class ServiceLocator implements ServiceCollectionInterface
    {
        /**
         * @param array<string, callable> $factories
         */
        public function __construct(private array $factories) {}

        public function get(string $id): mixed
        {
            return null;
        }

        public function has(string $id): bool
        {
            return false;
        }

        public function getProvidedServices(): array
        {
            return [];
        }

        public function count(): int
        {
            return 0;
        }

        public function getIterator(): \Traversable
        {
            return new \EmptyIterator();
        }
    }
}

namespace Symfony\Component\DependencyInjection\Attribute {
    #[\Attribute(\Attribute::TARGET_PARAMETER | \Attribute::TARGET_PROPERTY)]
    class Autowire {}

    #[\Attribute(\Attribute::TARGET_PARAMETER)]
    class AutowireLocator extends Autowire
    {
        public function __construct(
            string|array $services,
            ?string $indexAttribute = null,
            ?string $defaultIndexMethod = null,
            ?string $defaultPriorityMethod = null,
            string|array $exclude = [],
            bool $excludeSelf = true,
        ) {}
    }
}

namespace Symfony\Component\HttpFoundation {
    class Request
    {
        public function isMethod(string $method): bool
        {
            return true;
        }

        public function toArray(): array
        {
            return [];
        }
    }

    class Response
    {
        public const HTTP_FORBIDDEN = 403;
        public const HTTP_NOT_FOUND = 404;
        public const HTTP_UNPROCESSABLE_ENTITY = 422;

        public function __construct(?string $content = '', int $status = 200, array $headers = []) {}
    }

    class JsonResponse extends Response
    {
        public function __construct(mixed $data = null, int $status = 200, array $headers = [], bool $json = false) {}
    }
}

namespace Symfony\Bundle\FrameworkBundle\Controller {
    use Symfony\Contracts\Service\ServiceSubscriberInterface;

    abstract class AbstractController implements ServiceSubscriberInterface
    {
        public static function getSubscribedServices(): array
        {
            return [];
        }
    }
}

namespace Symfony\Bundle\FrameworkBundle\Test {
    use PHPUnit\Framework\TestCase;

    abstract class KernelTestCase extends TestCase {}
}

namespace Symfony\Component\Validator {
    abstract class Constraint {}

    interface ConstraintViolationListInterface extends \Traversable, \Countable, \ArrayAccess {}
}

namespace Symfony\Component\Validator\Constraints {
    class GroupSequence {}
}

namespace Symfony\Component\Validator\Validator {
    use Symfony\Component\Validator\Constraint;
    use Symfony\Component\Validator\Constraints\GroupSequence;
    use Symfony\Component\Validator\ConstraintViolationListInterface;

    interface ValidatorInterface
    {
        /**
         * @param Constraint|Constraint[]|null                          $constraints
         * @param string|GroupSequence|array<string|GroupSequence>|null $groups
         */
        public function validate(mixed $value, Constraint|array|null $constraints = null, string|GroupSequence|array|null $groups = null): ConstraintViolationListInterface;
    }
}

namespace Symfony\Component\HttpKernel\Attribute {
    use Symfony\Component\HttpFoundation\Response;
    use Symfony\Component\HttpKernel\Controller\ArgumentResolver\RequestPayloadValueResolver;
    use Symfony\Component\Validator\Constraints\GroupSequence;

    #[\Attribute(\Attribute::TARGET_CLASS)]
    class WithHttpStatus
    {
        /**
         * @param array<string, string> $headers
         */
        public function __construct(public readonly int $statusCode, public readonly array $headers = []) {}
    }

    #[\Attribute(\Attribute::TARGET_PARAMETER | \Attribute::IS_REPEATABLE)]
    class ValueResolver
    {
        /**
         * @param class-string|string $resolver
         */
        public function __construct(public string $resolver, public bool $disabled = false) {}
    }

    #[\Attribute(\Attribute::TARGET_PARAMETER)]
    class MapRequestPayload extends ValueResolver
    {
        /**
         * @param array<string>|string|null               $acceptFormat
         * @param array<string, mixed>                    $serializationContext
         * @param string|GroupSequence|array<string>|null $validationGroups
         * @param class-string                            $resolver
         * @param class-string|string|null                $type
         */
        public function __construct(
            public readonly array|string|null $acceptFormat = null,
            public readonly array $serializationContext = [],
            public readonly string|GroupSequence|array|null $validationGroups = null,
            string $resolver = RequestPayloadValueResolver::class,
            public readonly int $validationFailedStatusCode = Response::HTTP_UNPROCESSABLE_ENTITY,
            public readonly ?string $type = null,
        ) {
            parent::__construct($resolver);
        }
    }

    #[\Attribute(\Attribute::TARGET_PARAMETER)]
    class MapQueryString extends ValueResolver
    {
        /**
         * @param array<string, mixed>                    $serializationContext
         * @param string|GroupSequence|array<string>|null $validationGroups
         * @param class-string                            $resolver
         */
        public function __construct(
            public readonly array $serializationContext = [],
            public readonly string|GroupSequence|array|null $validationGroups = null,
            string $resolver = RequestPayloadValueResolver::class,
            public readonly int $validationFailedStatusCode = Response::HTTP_NOT_FOUND,
            public readonly ?string $key = null,
        ) {
            parent::__construct($resolver);
        }
    }
}

namespace Symfony\Component\Messenger\Attribute {
    #[\Attribute(\Attribute::TARGET_CLASS | \Attribute::TARGET_METHOD | \Attribute::IS_REPEATABLE)]
    class AsMessageHandler
    {
        public function __construct(
            public ?string $bus = null,
            public ?string $fromTransport = null,
            public ?string $handles = null,
            public ?string $method = null,
            public int $priority = 0,
            public bool $sign = false,
        ) {}
    }
}

namespace Symfony\Component\Routing\Attribute {
    class DeprecatedAlias {}

    #[\Attribute(\Attribute::IS_REPEATABLE | \Attribute::TARGET_CLASS | \Attribute::TARGET_METHOD)]
    class Route
    {
        public function __construct(
            public string|array|null $path = null,
            public ?string $name = null,
            public array $requirements = [],
            public array $options = [],
            public array $defaults = [],
            public ?string $host = null,
            array|string $methods = [],
            array|string $schemes = [],
            public ?string $condition = null,
            public ?int $priority = null,
            ?string $locale = null,
            ?string $format = null,
            ?bool $utf8 = null,
            ?bool $stateless = null,
            string|array|null $env = null,
            string|DeprecatedAlias|array $alias = [],
        ) {}
    }
}

namespace Symfony\Component\ExpressionLanguage {
    class Expression {}
}

namespace Symfony\Component\Security\Http\Attribute {
    use Symfony\Component\ExpressionLanguage\Expression;
    use Symfony\Component\HttpKernel\Attribute\ValueResolver;
    use Symfony\Component\Security\Http\Controller\UserValueResolver;

    #[\Attribute(\Attribute::IS_REPEATABLE | \Attribute::TARGET_CLASS | \Attribute::TARGET_METHOD | \Attribute::TARGET_FUNCTION)]
    class IsGranted
    {
        /**
         * @param string[]|string $methods
         */
        public function __construct(
            public string|Expression|\Closure $attribute,
            public array|string|Expression|\Closure|null $subject = null,
            public ?string $message = null,
            public ?int $statusCode = null,
            public ?int $exceptionCode = null,
            array|string $methods = [],
        ) {}
    }

    #[\Attribute(\Attribute::TARGET_PARAMETER)]
    class CurrentUser extends ValueResolver
    {
        public function __construct(bool $disabled = false, string $resolver = UserValueResolver::class)
        {
            parent::__construct($resolver, $disabled);
        }
    }
}

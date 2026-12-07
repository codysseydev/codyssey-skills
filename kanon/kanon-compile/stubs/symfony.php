<?php

// Shells of the Symfony and PSR classes the PHPStan proofs resolve. Loaded by `prove` only, never emitted.
//
// Psr\Container\ContainerInterface       SYM-001, SYM-005 (PHP-001 reads the same stub).
// Symfony ServiceLocator, AutowireLocator SYM-005 (the good example's closed locator).
// HttpFoundation Request, Response, JsonResponse   SYM-060 (status 403), SYM-039, SYM-004.
// Validator ValidatorInterface            SYM-039.
// HttpKernel WithHttpStatus, Messenger AsMessageHandler, Routing Route, Security IsGranted and CurrentUser,
// HttpKernel MapRequestPayload and MapQueryString   the attribute names the examples of SYM-059, SYM-060,
// SYM-061, SYM-039 and SYM-069 carry.

namespace Psr\Container {
    interface ContainerInterface
    {
        public function get(string $id): mixed;

        public function has(string $id): bool;
    }
}

namespace Symfony\Component\DependencyInjection {
    use Psr\Container\ContainerInterface;

    class ServiceLocator implements ContainerInterface
    {
        public function get(string $id): mixed
        {
            return null;
        }

        public function has(string $id): bool
        {
            return false;
        }
    }
}

namespace Symfony\Component\DependencyInjection\Attribute {
    #[\Attribute(\Attribute::TARGET_PARAMETER)]
    class AutowireLocator
    {
        public function __construct(array|string $services) {}
    }
}

namespace Symfony\Component\HttpFoundation {
    class Request
    {
        public function toArray(): array
        {
            return [];
        }
    }

    class Response
    {
        public const HTTP_FORBIDDEN = 403;

        public function __construct(?string $content = '', int $status = 200, array $headers = []) {}
    }

    class JsonResponse extends Response
    {
        public function __construct(mixed $data = null, int $status = 200, array $headers = [], bool $json = false) {}
    }
}

namespace Symfony\Bundle\FrameworkBundle\Controller {
    abstract class AbstractController {}
}

namespace Symfony\Component\Validator\Validator {
    interface ValidatorInterface
    {
        public function validate(mixed $value, mixed $constraints = null, mixed $groups = null): mixed;
    }
}

namespace Symfony\Component\HttpKernel\Attribute {
    #[\Attribute]
    class WithHttpStatus
    {
        public function __construct(public int $statusCode, public array $headers = []) {}
    }

    #[\Attribute]
    class MapRequestPayload {}

    #[\Attribute]
    class MapQueryString
    {
        public function __construct(public int $validationFailedStatusCode = 404) {}
    }
}

namespace Symfony\Component\Messenger\Attribute {
    #[\Attribute]
    class AsMessageHandler
    {
        public function __construct(public ?string $bus = null) {}
    }
}

namespace Symfony\Component\Routing\Attribute {
    #[\Attribute]
    class Route
    {
        public function __construct(public ?string $path = null, public ?string $name = null, public array $methods = []) {}
    }
}

namespace Symfony\Component\Security\Http\Attribute {
    #[\Attribute]
    class IsGranted
    {
        public function __construct(public mixed $attribute, public mixed $subject = null) {}
    }

    #[\Attribute]
    class CurrentUser {}
}

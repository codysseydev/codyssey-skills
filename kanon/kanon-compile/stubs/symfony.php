<?php

// Class shells of Symfony and PSR, extracted from symfony 7 and psr/container, psr/clock. Loaded with PHPStan's scanFiles
// by `prove` only; never emitted. Every class is declared once, here or in laravel.php, doctrine.php or phpunit.php.
// Needed by: PHP-001, PHP-041, SYM-001, SYM-004, SYM-005, SYM-060 (and AUTH-004, HTTP-009, MD-032 through laravel.php).

namespace Psr\Container {
    interface ContainerInterface
    {
        public function get(string $id);

        public function has(string $id): bool;
    }
}

namespace Psr\Clock {
    interface ClockInterface
    {
        public function now(): \DateTimeImmutable;
    }
}

namespace Symfony\Component\Clock {
    interface ClockInterface extends \Psr\Clock\ClockInterface
    {
    }
}

namespace Symfony\Contracts\Service {
    interface ServiceProviderInterface extends \Psr\Container\ContainerInterface
    {
        public function getProvidedServices(): array;
    }
}

namespace Symfony\Component\DependencyInjection {
    interface ContainerInterface extends \Psr\Container\ContainerInterface
    {
    }

    class ServiceLocator implements \Symfony\Contracts\Service\ServiceProviderInterface
    {
        public function get(string $id): mixed
        {
        }

        public function has(string $id): bool
        {
        }

        public function getProvidedServices(): array
        {
        }
    }
}

namespace Symfony\Component\DependencyInjection\Attribute {
    #[\Attribute(\Attribute::TARGET_PARAMETER)]
    class AutowireLocator
    {
        public function __construct(string|array $services, ?string $indexAttribute = null, string|array|null $exclude = [], bool|string|null $excludeSelf = true)
        {
        }
    }
}

namespace Symfony\Component\HttpFoundation {
    class Request
    {
        public function get(string $key, mixed $default = null): mixed
        {
        }

        public function isMethod(string $method): bool
        {
        }
    }

    class Response
    {
        public const HTTP_FORBIDDEN = 403;

        public function __construct(?string $content = '', int $status = 200, array $headers = [])
        {
        }
    }

    class JsonResponse extends Response
    {
        public function __construct(mixed $data = null, int $status = 200, array $headers = [], bool $json = false)
        {
        }
    }
}

namespace Symfony\Component\HttpKernel\Exception {
    class HttpException extends \RuntimeException
    {
        public function __construct(int $statusCode, string $message = '', ?\Throwable $previous = null, array $headers = [], int $code = 0)
        {
        }
    }

    class NotFoundHttpException extends HttpException
    {
        public function __construct(string $message = '', ?\Throwable $previous = null, int $code = 0, array $headers = [])
        {
        }
    }
}

<?php

// Laravel and PHPUnit shells for the PHPStan proof runs (scanFiles, never emitted into a project). Only the
// members the proofs read are declared. Symfony classes live in symfony.php, so the Illuminate response classes
// here are standalone instead of extending them.
//
// Needed by:
//   AUTH-001  Illuminate\Http\Request (input, get, query, post, __get)
//   AUTH-003  App\Teams\Team\Team, Eloquent Model and Builder (find)
//   AUTH-004  abort(), abort_if(), abort_unless(), response(), ResponseFactory, Illuminate\Http\JsonResponse and Response
//   HTTP-009  Illuminate\Foundation\Http\FormRequest, Request::isMethod()
//   INT-011, PERS-007  env(), config()
//   MD-032    Illuminate\Database\Eloquent\Model, Illuminate\Database\Eloquent\ModelNotFoundException
//   PHP-001   app(), resolve(), Illuminate\Contracts\Container\Container
//   TEST-005  App\Billing\Invoice\Invoice, Model::create(), PHPUnit\Framework\TestCase
//   TEST-010  PHPUnit\Framework\Assert::assertEquals() and assertSame()

namespace Illuminate\Http {
    class Request
    {
        public function input(?string $key = null, mixed $default = null): mixed {}

        public function get(string $key, mixed $default = null): mixed {}

        public function query(?string $key = null, mixed $default = null): mixed {}

        public function post(?string $key = null, mixed $default = null): mixed {}

        public function isMethod(string $method): bool {}

        public function __get(string $key): mixed {}
    }

    class JsonResponse
    {
        public function __construct(mixed $data = null, int $status = 200, array $headers = []) {}
    }

    class Response
    {
        public const HTTP_FORBIDDEN = 403;

        public function __construct(mixed $content = '', int $status = 200, array $headers = []) {}
    }
}

namespace Illuminate\Foundation\Http {
    class FormRequest extends \Illuminate\Http\Request
    {
        public function authorize(): bool {}

        public function rules(): array {}
    }
}

namespace Illuminate\Routing {
    class Controller {}
}

namespace Illuminate\Contracts\Routing {
    interface ResponseFactory
    {
        public function json(mixed $data = [], int $status = 200, array $headers = [], int $options = 0): \Illuminate\Http\JsonResponse;

        public function make(mixed $content = '', int $status = 200, array $headers = []): \Illuminate\Http\Response;
    }
}

namespace Illuminate\Contracts\Container {
    interface Container
    {
        public function make(string $abstract, array $parameters = []): mixed;

        public function get(string $id): mixed;
    }
}

namespace Illuminate\Database\Eloquent {
    class ModelNotFoundException extends \RuntimeException {}

    class Builder
    {
        public function find(mixed $id): ?Model {}

        public function findOrFail(mixed $id): Model {}
    }

    class Model
    {
        public static function query(): Builder {}

        public static function find(mixed $id): ?static {}

        public static function findOrFail(mixed $id): static {}

        public static function create(array $attributes = []): static {}
    }
}

namespace App\Teams\Team {
    class Team extends \Illuminate\Database\Eloquent\Model
    {
        public static function findByIdForMemberOrFail(int $teamId, int $userId): static {}
    }
}

namespace App\Billing\Invoice {
    class Invoice extends \Illuminate\Database\Eloquent\Model {}
}

namespace PHPUnit\Framework {
    abstract class Assert
    {
        public static function assertEquals(mixed $expected, mixed $actual, string $message = ''): void {}

        public static function assertSame(mixed $expected, mixed $actual, string $message = ''): void {}
    }

    abstract class TestCase extends Assert {}
}

namespace {
    function abort(int $code, string $message = '', array $headers = []): never {}

    function abort_if(bool $boolean, int $code, string $message = '', array $headers = []): void {}

    function abort_unless(bool $boolean, int $code, string $message = '', array $headers = []): void {}

    function response(mixed $content = '', int $status = 200, array $headers = []): \Illuminate\Contracts\Routing\ResponseFactory {}

    function env(string $key, mixed $default = null): mixed {}

    function config(array|string|null $key = null, mixed $default = null): mixed {}

    function app(?string $abstract = null, array $parameters = []): mixed {}

    function resolve(string $name, array $parameters = []): mixed {}
}

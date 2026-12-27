<?php

// Laravel and PHPUnit shells for the PHPStan proof runs (scanFiles, never emitted into a project). Only the
// members the proofs read are declared, with the parents, signatures and docblocks of laravel/framework 12.x and
// phpunit/phpunit 11 and 12. The Illuminate request and response classes extend the Symfony shells in symfony.php,
// and the Container contract extends Psr\Container\ContainerInterface from the same file. `prove` scans every file in
// this folder together, so the three files resolve each other.
//
// Needed by:
//   AUTH-001  Illuminate\Http\Request (input, get, query, post, __get)
//   AUTH-005  Illuminate\Foundation\Http\FormRequest
//   AUTH-003  App\Teams\Team\Team, Eloquent Model::query(), Model::__callStatic() and Builder::find()
//   AUTH-004  abort(), abort_if(), abort_unless(), response(), ResponseFactory, Illuminate\Http\JsonResponse and Response
//   HTTP-004  Eloquent Model, ContextualAttribute, Illuminate\Container\Attributes\CurrentUser and RouteParameter
//   MD-001, MD-002, PERF-003  Eloquent Model with its own $casts, $fillable, $guarded and $with, so a rule that takes the
//             inherited property for one of the model trips on every model here as in a project
//   MD-022    App\Billing\Invoice\Invoice
//   HTTP-009  Illuminate\Foundation\Http\FormRequest (isMethod() is declared on the Symfony Request in symfony.php)
//   INT-011, PERS-007  env(), config()
//   MD-032    Illuminate\Database\Eloquent\Model, Illuminate\Database\Eloquent\ModelNotFoundException
//   PHP-001   app(), resolve(), Illuminate\Contracts\Container\Container
//   TEST-005  App\Billing\Invoice\Invoice, Model::__callStatic() (Invoice::create() has no static declaration),
//             PHPUnit\Framework\TestCase
//   TEST-010  PHPUnit\Framework\Assert::assertEquals() and assertSame()

namespace Illuminate\Http {
    class Request extends \Symfony\Component\HttpFoundation\Request
    {
        // Real: declared in the Concerns\InteractsWithInput trait that Request uses, with no native types.
        /**
         * @param  string|null  $key
         * @param  mixed  $default
         * @return mixed
         */
        public function input($key = null, $default = null) {}

        /**
         * @param  string|null  $key
         * @param  string|array|null  $default
         * @return string|array|null
         */
        public function query($key = null, $default = null) {}

        /**
         * @param  string|null  $key
         * @param  string|array|null  $default
         * @return string|array|null
         */
        public function post($key = null, $default = null) {}

        public function get(string $key, mixed $default = null): mixed {}

        /**
         * @param  string  $key
         * @return mixed
         */
        public function __get($key) {}
    }

    class JsonResponse extends \Symfony\Component\HttpFoundation\JsonResponse
    {
        /**
         * @param  mixed  $data
         * @param  int  $status
         * @param  array  $headers
         * @param  int  $options
         * @param  bool  $json
         */
        public function __construct($data = null, $status = 200, $headers = [], $options = 0, $json = false) {}
    }

    class Response extends \Symfony\Component\HttpFoundation\Response
    {
        /**
         * @param  mixed  $content
         * @param  int  $status
         * @param  array  $headers
         */
        public function __construct($content = '', $status = 200, array $headers = []) {}
    }
}

namespace Illuminate\Foundation\Http {
    class FormRequest extends \Illuminate\Http\Request {}
}

namespace Illuminate\Routing {
    abstract class Controller {}
}

namespace Illuminate\Contracts\Support {
    interface Responsable {}
}

namespace Illuminate\Contracts\Routing {
    interface ResponseFactory
    {
        /**
         * @param  array|string  $content
         * @param  int  $status
         * @param  array  $headers
         * @return \Illuminate\Http\Response
         */
        public function make($content = '', $status = 200, array $headers = []);

        /**
         * @param  mixed  $data
         * @param  int  $status
         * @param  array  $headers
         * @param  int  $options
         * @return \Illuminate\Http\JsonResponse
         */
        public function json($data = [], $status = 200, array $headers = [], $options = 0);

        /**
         * @param  int  $status
         * @param  array  $headers
         * @return \Illuminate\Http\Response
         */
        public function noContent($status = 204, array $headers = []);

        /**
         * @param  string  $view
         * @param  array  $data
         * @param  int  $status
         * @param  array  $headers
         * @return \Illuminate\Http\Response
         */
        public function view($view, $data = [], $status = 200, array $headers = []);
    }
}

namespace Illuminate\Contracts\Container {
    interface ContextualAttribute {}

    interface Container extends \Psr\Container\ContainerInterface
    {
        /**
         * @template TClass of object
         *
         * @param  string|class-string<TClass>  $id
         * @return ($id is class-string<TClass> ? TClass : mixed)
         */
        public function get(string $id);

        /**
         * @template TClass of object
         *
         * @param  string|class-string<TClass>  $abstract
         * @param  array  $parameters
         * @return ($abstract is class-string<TClass> ? TClass : mixed)
         */
        public function make($abstract, array $parameters = []);
    }
}

namespace Illuminate\Container\Attributes {
    #[\Attribute(\Attribute::TARGET_PARAMETER)]
    class Authenticated implements \Illuminate\Contracts\Container\ContextualAttribute
    {
        public function __construct(public ?string $guard = null) {}
    }

    #[\Attribute(\Attribute::TARGET_PARAMETER)]
    class CurrentUser extends Authenticated {}

    #[\Attribute(\Attribute::TARGET_PARAMETER)]
    class RouteParameter implements \Illuminate\Contracts\Container\ContextualAttribute
    {
        public function __construct(public ?string $parameter = null) {}
    }
}

namespace Illuminate\Database {
    class RecordsNotFoundException extends \RuntimeException {}
}

namespace Illuminate\Database\Eloquent {
    /**
     * @template TModel of \Illuminate\Database\Eloquent\Model
     */
    class ModelNotFoundException extends \Illuminate\Database\RecordsNotFoundException {}

    /**
     * @template TModel of \Illuminate\Database\Eloquent\Model
     */
    class Builder
    {
        // Real return: ($id is (Arrayable|array) ? Collection<int, TModel> : TModel|null). Collection is not shelled.
        /**
         * @param  mixed  $id
         * @param  array|string  $columns
         * @return TModel|null
         */
        public function find($id, $columns = ['*']) {}

        /**
         * @param  mixed  $id
         * @param  array|string  $columns
         * @return TModel
         *
         * @throws \Illuminate\Database\Eloquent\ModelNotFoundException<TModel>
         */
        public function findOrFail($id, $columns = ['*']) {}
    }

    // Real Model declares no static find(), findOrFail() or create(). A static call goes through __callStatic, which
    // forwards to a new instance's __call, which forwards to the Builder.
    abstract class Model
    {
        protected $casts = [];

        /** @var array<int, string> */
        protected $fillable = [];

        /** @var array<string>|bool */
        protected $guarded = ['*'];

        /** @var array */
        protected $with = [];

        /**
         * @return \Illuminate\Database\Eloquent\Builder<static>
         */
        public static function query() {}

        /**
         * @param  string  $method
         * @param  array  $parameters
         * @return mixed
         */
        public function __call($method, $parameters) {}

        /**
         * @param  string  $method
         * @param  array  $parameters
         * @return mixed
         */
        public static function __callStatic($method, $parameters) {}
    }
}

// Fixture classes, not framework.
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
        final public static function assertEquals(mixed $expected, mixed $actual, string $message = ''): void {}

        final public static function assertSame(mixed $expected, mixed $actual, string $message = ''): void {}
    }

    abstract class TestCase extends Assert {}
}

namespace {
    /**
     * @param  \Symfony\Component\HttpFoundation\Response|\Illuminate\Contracts\Support\Responsable|int  $code
     * @param  string  $message
     * @return never
     */
    function abort($code, $message = '', array $headers = []) {}

    /**
     * @param  bool  $boolean
     * @param  \Symfony\Component\HttpFoundation\Response|\Illuminate\Contracts\Support\Responsable|int  $code
     * @param  string  $message
     */
    function abort_if($boolean, $code, $message = '', array $headers = []): void {}

    /**
     * @param  bool  $boolean
     * @param  \Symfony\Component\HttpFoundation\Response|\Illuminate\Contracts\Support\Responsable|int  $code
     * @param  string  $message
     */
    function abort_unless($boolean, $code, $message = '', array $headers = []): void {}

    /**
     * @param  \Illuminate\Contracts\View\View|string|array|null  $content
     * @param  int  $status
     * @return ($content is null ? \Illuminate\Contracts\Routing\ResponseFactory : \Illuminate\Http\Response)
     */
    function response($content = null, $status = 200, array $headers = []): \Illuminate\Contracts\Routing\ResponseFactory|\Illuminate\Http\Response {}

    /**
     * @param  string  $key
     * @param  mixed  $default
     * @return mixed
     */
    function env($key, $default = null) {}

    // Real return: ($key is null ? Illuminate\Config\Repository : ($key is string ? mixed : null)). Repository is not shelled.
    /**
     * @param  array<string, mixed>|string|null  $key
     * @param  mixed  $default
     * @return mixed
     */
    function config($key = null, $default = null) {}

    // Real return: ($abstract is class-string<TClass> ? TClass : ($abstract is null ? Application : mixed)). Application is not shelled.
    /**
     * @template TClass of object
     *
     * @param  string|class-string<TClass>|null  $abstract
     * @return ($abstract is class-string<TClass> ? TClass : mixed)
     */
    function app($abstract = null, array $parameters = []) {}

    /**
     * @template TClass of object
     *
     * @param  string|class-string<TClass>  $name
     * @return ($name is class-string<TClass> ? TClass : mixed)
     */
    function resolve($name, array $parameters = []) {}
}

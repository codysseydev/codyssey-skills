<?php

// Class and function shells of Laravel 10, extracted from laravel/framework. Eloquent forwards static calls such as
// Team::find() through Model::__callStatic(), as the real class does, so PHPStan without larastan cannot see them.
// Loaded with PHPStan's scanFiles by `prove` only; never emitted. It extends the HttpFoundation shells of symfony.php.
// Needed by: AUTH-001, AUTH-003, AUTH-004, HTTP-009, INT-011, MD-032, PERS-007, PHP-001, TEST-005, TEST-010.

namespace Illuminate\Http\Concerns {
    trait InteractsWithInput
    {
        public function input($key = null, $default = null)
        {
        }

        public function query($key = null, $default = null)
        {
        }

        public function string($key, $default = null)
        {
        }

        public function integer($key, $default = 0)
        {
        }
    }
}

namespace Illuminate\Http {
    class Request extends \Symfony\Component\HttpFoundation\Request
    {
        use Concerns\InteractsWithInput;

        public function get(string $key, mixed $default = null): mixed
        {
        }

        public function user($guard = null)
        {
        }
    }

    class Response extends \Symfony\Component\HttpFoundation\Response
    {
        public function __construct($content = '', $status = 200, array $headers = [])
        {
        }
    }

    class JsonResponse extends \Symfony\Component\HttpFoundation\JsonResponse
    {
        public function __construct($data = null, $status = 200, $headers = [], $options = 0, $json = false)
        {
        }
    }
}

namespace Illuminate\Foundation\Http {
    class FormRequest extends \Illuminate\Http\Request
    {
        public function validated($key = null, $default = null)
        {
        }
    }
}

namespace Illuminate\Contracts\Routing {
    interface ResponseFactory
    {
        public function make($content = '', $status = 200, array $headers = []);

        public function noContent($status = 204, array $headers = []);

        public function json($data = [], $status = 200, array $headers = [], $options = 0);
    }
}

namespace Illuminate\Routing {
    class ResponseFactory implements \Illuminate\Contracts\Routing\ResponseFactory
    {
        public function make($content = '', $status = 200, array $headers = [])
        {
        }

        public function noContent($status = 204, array $headers = [])
        {
        }

        public function json($data = [], $status = 200, array $headers = [], $options = 0)
        {
        }
    }
}

namespace Illuminate\Database\Eloquent {
    class Builder
    {
        public function find($id, $columns = ['*'])
        {
        }

        public function create(array $attributes = [])
        {
        }
    }

    abstract class Model
    {
        public function __call($method, $parameters)
        {
        }

        public static function __callStatic($method, $parameters)
        {
        }

        /**
         * @return \Illuminate\Database\Eloquent\Builder|static
         */
        public static function query()
        {
        }
    }
}

namespace Illuminate\Foundation\Testing {
    abstract class TestCase extends \PHPUnit\Framework\TestCase
    {
    }
}

// The skeleton's tests/TestCase.php.
namespace Tests {
    abstract class TestCase extends \Illuminate\Foundation\Testing\TestCase
    {
    }
}

namespace {
    function abort($code, $message = '', array $headers = [])
    {
    }

    function abort_if($boolean, $code, $message = '', array $headers = [])
    {
    }

    function abort_unless($boolean, $code, $message = '', array $headers = [])
    {
    }

    function app($abstract = null, array $parameters = [])
    {
    }

    function resolve($name, array $parameters = [])
    {
    }

    function env($key, $default = null)
    {
    }

    /**
     * @return \Illuminate\Http\Response|\Illuminate\Contracts\Routing\ResponseFactory
     */
    function response($content = '', $status = 200, array $headers = [])
    {
    }
}

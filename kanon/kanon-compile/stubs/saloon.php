<?php

// Saloon shells for the PHPStan proof runs (scanFiles, never emitted into a project). Only what the examples name is
// declared, after saloonphp/saloon 3.
//
// Needed by:
//   INT-010  Saloon\Http\Request, Saloon\Contracts\Body\HasBody, Saloon\Enums\Method, Saloon\Traits\Body\HasJsonBody

namespace Saloon\Enums {
    enum Method: string
    {
        case GET = 'GET';
        case POST = 'POST';
    }
}

namespace Saloon\Contracts\Body {
    interface HasBody {}
}

namespace Saloon\Traits\Body {
    trait HasJsonBody {}
}

namespace Saloon\Http {
    abstract class Request
    {
        abstract public function resolveEndpoint(): string;
    }
}

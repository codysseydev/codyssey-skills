<?php

// Class shells of PHPUnit 12: assertEquals() and assertSame() are final static methods of Assert, which TestCase extends.
// Loaded with PHPStan's scanFiles by `prove` only; never emitted. Needed by: SYM-111, SYM-116, TEST-005, TEST-010.

namespace PHPUnit\Framework {
    abstract class Assert
    {
        final public static function assertEquals(mixed $expected, mixed $actual, string $message = ''): void
        {
        }

        final public static function assertSame(mixed $expected, mixed $actual, string $message = ''): void
        {
        }
    }

    abstract class TestCase extends Assert
    {
    }
}

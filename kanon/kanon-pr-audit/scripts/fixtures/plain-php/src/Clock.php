<?php

declare(strict_types=1);

namespace Example\PlainPhp;

final class Clock
{
    private static ?self $instance = null;

    private function __construct()
    {
    }

    public static function getInstance(): self
    {
        return self::$instance ??= new self();
    }

    public function now(): \DateTimeImmutable
    {
        return new \DateTimeImmutable();
    }
}

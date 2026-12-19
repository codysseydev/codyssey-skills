<?php

declare(strict_types=1);

namespace Acme\Ledger;

final class Ledger
{
    /** @var list<int> */
    private array $entries = [];

    public function add(int $cents): void
    {
        $this->entries[] = $cents;
    }

    public function total(): int
    {
        return array_sum($this->entries);
    }
}

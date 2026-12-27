<?php

// Filament shells for the PHPStan proof runs (scanFiles, never emitted into a project). The widget classes follow
// filament/widgets 4.x: the polling property and its getter come from the CanPoll trait, the parent is Widget.
// Livewire\Component, the real parent of Widget, is left out.
//
// Needed by:
//   FIL-012  Widget, StatsOverviewWidget, ChartWidget, TableWidget, Concerns\CanPoll

namespace Filament\Widgets\Concerns {
    trait CanPoll
    {
        protected ?string $pollingInterval = '5s';

        protected function getPollingInterval(): ?string
        {
            return $this->pollingInterval;
        }
    }
}

namespace Filament\Widgets {
    abstract class Widget {}

    class StatsOverviewWidget extends Widget
    {
        use Concerns\CanPoll;
    }

    abstract class ChartWidget extends Widget
    {
        use Concerns\CanPoll;
    }

    class TableWidget extends Widget {}
}

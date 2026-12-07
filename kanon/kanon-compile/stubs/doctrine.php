<?php

// Shells of the Doctrine classes the PHPStan proofs resolve. Loaded by `prove` only, never emitted.
//
// Doctrine\ORM EntityManagerInterface, EntityManager   SYM-027 (flush, wrapInTransaction, beginTransaction, commit).
// Doctrine\ORM\EntityRepository, ServiceEntityRepository   SYM-059 (find), SYM-096 (findAll).
// Doctrine\ORM\Mapping OneToMany, ManyToOne, OneToOne, ManyToMany   SYM-098 (fetch: 'EAGER').

namespace Doctrine\ORM {
    interface EntityManagerInterface
    {
        public function flush(): void;

        public function wrapInTransaction(callable $func): mixed;

        public function beginTransaction(): void;

        public function commit(): void;

        public function persist(object $object): void;

        public function find(string $className, mixed $id): ?object;

        public function clear(): void;
    }

    class EntityManager implements EntityManagerInterface
    {
        public function flush(): void {}

        public function wrapInTransaction(callable $func): mixed
        {
            return $func();
        }

        public function beginTransaction(): void {}

        public function commit(): void {}

        public function persist(object $object): void {}

        public function find(string $className, mixed $id): ?object
        {
            return null;
        }

        public function clear(): void {}
    }

    class EntityRepository
    {
        public function find(mixed $id): ?object
        {
            return null;
        }

        public function findAll(): array
        {
            return [];
        }

        public function findBy(array $criteria): array
        {
            return [];
        }
    }
}

namespace Doctrine\Bundle\DoctrineBundle\Repository {
    class ServiceEntityRepository extends \Doctrine\ORM\EntityRepository {}
}

namespace Doctrine\ORM\Mapping {
    #[\Attribute(\Attribute::TARGET_PROPERTY)]
    class OneToMany
    {
        public function __construct(public ?string $targetEntity = null, public ?string $mappedBy = null, public string $fetch = 'LAZY') {}
    }

    #[\Attribute(\Attribute::TARGET_PROPERTY)]
    class ManyToOne
    {
        public function __construct(public ?string $targetEntity = null, public string $fetch = 'LAZY') {}
    }

    #[\Attribute(\Attribute::TARGET_PROPERTY)]
    class OneToOne
    {
        public function __construct(public ?string $targetEntity = null, public string $fetch = 'LAZY') {}
    }

    #[\Attribute(\Attribute::TARGET_PROPERTY)]
    class ManyToMany
    {
        public function __construct(public ?string $targetEntity = null, public string $fetch = 'LAZY') {}
    }
}

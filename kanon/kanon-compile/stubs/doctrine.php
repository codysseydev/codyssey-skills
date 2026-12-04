<?php

// Class shells of Doctrine ORM 3 and Persistence 4, extracted from the real interfaces: flush() and persist() are declared on
// ObjectManager, find() and findAll() on ObjectRepository. Loaded with PHPStan's scanFiles by `prove` only; never emitted.
// Needed by: SYM-027, SYM-059, SYM-096, SYM-111.

namespace Doctrine\Persistence {
    interface ObjectManager
    {
        public function find(string $className, mixed $id): ?object;

        public function persist(object $object): void;

        public function remove(object $object): void;

        public function clear(): void;

        public function flush(): void;

        public function getRepository(string $className): ObjectRepository;
    }

    interface ObjectRepository
    {
        public function find(mixed $id): ?object;

        public function findAll(): array;

        public function findBy(array $criteria, ?array $orderBy = null, ?int $limit = null, ?int $offset = null): array;

        public function findOneBy(array $criteria): ?object;
    }
}

namespace Doctrine\ORM {
    interface EntityManagerInterface extends \Doctrine\Persistence\ObjectManager
    {
        public function beginTransaction(): void;

        public function commit(): void;

        public function wrapInTransaction(callable $func): mixed;
    }

    class EntityManager implements EntityManagerInterface
    {
        public function find(string $className, mixed $id): ?object
        {
        }

        public function persist(object $object): void
        {
        }

        public function remove(object $object): void
        {
        }

        public function clear(): void
        {
        }

        public function flush(): void
        {
        }

        public function getRepository(string $className): \Doctrine\Persistence\ObjectRepository
        {
        }

        public function beginTransaction(): void
        {
        }

        public function commit(): void
        {
        }

        public function wrapInTransaction(callable $func): mixed
        {
        }
    }

    class EntityRepository implements \Doctrine\Persistence\ObjectRepository
    {
        public function find(mixed $id): ?object
        {
        }

        public function findAll(): array
        {
        }

        public function findBy(array $criteria, ?array $orderBy = null, ?int $limit = null, ?int $offset = null): array
        {
        }

        public function findOneBy(array $criteria): ?object
        {
        }
    }
}

namespace Doctrine\Bundle\DoctrineBundle\Repository {
    class ServiceEntityRepository extends \Doctrine\ORM\EntityRepository
    {
    }
}

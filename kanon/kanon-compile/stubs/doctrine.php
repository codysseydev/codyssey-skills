<?php

// Shells of the Doctrine classes the PHPStan proofs resolve. Loaded by `prove` only, never emitted.
// Signatures, parents and phpdoc follow upstream: doctrine/orm 3.8.x, doctrine/persistence 3.4.x and 4.3.x,
// doctrine/collections 2.6.x, doctrine/doctrine-bundle 3.5.x. Members no proof reads are left out.
//
// Doctrine\ORM EntityManagerInterface, EntityManager   SYM-027 (flush, wrapInTransaction, beginTransaction, commit).
// Doctrine\DBAL Connection   SYM-027 (beginTransaction, commit).
// Doctrine\ORM\EntityRepository, Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository   SYM-059 (find), SYM-096 (findAll).
// Doctrine\ORM\Mapping OneToMany, ManyToOne, OneToOne, ManyToMany   SYM-098 (fetch: 'EAGER').
// Doctrine\Persistence ObjectManager   SYM-027 (flush), SYM-078 (flush), SYM-111 (persist).
// Doctrine\Persistence\Event LifecycleEventArgs, Doctrine\ORM\Event PostPersistEventArgs, PostUpdateEventArgs   SYM-078 (getObjectManager).
// Symfony\Bridge\Doctrine\Attribute AsEntityListener, Doctrine\ORM\Mapping PrePersist, PostUpdate   SYM-078 (the attribute names the
//   examples carry; PHPStan only reads the attributes of a class it can resolve).
// Doctrine\Migrations AbstractMigration   SYM-080 (down).
// Doctrine\Persistence ObjectManager, ObjectRepository and Doctrine\Common\Collections\Selectable are the real parents.

namespace Doctrine\Common\Collections {
    /**
     * @phpstan-template TKey as array-key
     * @phpstan-template-covariant T
     */
    interface Selectable {}
}

namespace Doctrine\Persistence {
    interface ObjectManager
    {
        /**
         * @param string $className The class name of the object to find.
         * @param mixed  $id        The identity of the object to find.
         * @phpstan-param class-string<T> $className
         *
         * @return object|null The found object.
         * @phpstan-return T|null
         *
         * @template T of object
         */
        public function find(string $className, mixed $id): object|null;

        public function persist(object $object): void;

        public function clear(): void;

        public function flush(): void;
    }

    /**
     * @template-covariant T of object
     */
    interface ObjectRepository
    {
        /**
         * @param mixed $id The identifier.
         *
         * @return object|null The object.
         * @phpstan-return T|null
         */
        public function find(mixed $id): object|null;

        /**
         * @return array<int, object> The objects.
         * @phpstan-return list<T>
         */
        public function findAll(): array;

        /**
         * @param array<string, mixed>       $criteria
         * @param array<string, string>|null $orderBy
         * @phpstan-param array<string, 'asc'|'desc'|'ASC'|'DESC'>|null $orderBy
         *
         * @return array<int, object> The objects.
         * @phpstan-return list<T>
         */
        public function findBy(
            array $criteria,
            array|null $orderBy = null,
            int|null $limit = null,
            int|null $offset = null,
        ): array;
    }
}

namespace Doctrine\ORM {
    use Doctrine\Common\Collections\Selectable;
    use Doctrine\Persistence\ObjectManager;
    use Doctrine\Persistence\ObjectRepository;

    interface EntityManagerInterface extends ObjectManager
    {
        public function beginTransaction(): void;

        /**
         * @phpstan-param callable(self): T $func The function to execute transactionally.
         *
         * @return mixed The value returned from the closure.
         * @phpstan-return T
         *
         * @param-immediately-invoked-callable $func
         * @template T
         */
        public function wrapInTransaction(callable $func): mixed;

        public function commit(): void;

        /**
         * @param int|null $lockMode Upstream type is LockMode|int|null (Doctrine\DBAL\LockMode is not stubbed).
         * @phpstan-param class-string<T> $className
         *
         * @return object|null The entity instance or NULL if the entity can not be found.
         * @phpstan-return T|null
         *
         * @template T of object
         */
        public function find(string $className, mixed $id, int|null $lockMode = 0, int|null $lockVersion = null): object|null;
    }

    class EntityManager implements EntityManagerInterface
    {
        public function flush(): void {}

        public function wrapInTransaction(callable $func): mixed
        {
            return $func($this);
        }

        public function beginTransaction(): void {}

        public function commit(): void {}

        public function persist(object $object): void {}

        public function find($className, mixed $id, int|null $lockMode = 0, int|null $lockVersion = null): object|null
        {
            return null;
        }

        public function clear(): void {}
    }

    /**
     * @template T of object
     * @template-implements Selectable<int,T>
     * @template-implements ObjectRepository<T>
     */
    class EntityRepository implements ObjectRepository, Selectable
    {
        /**
         * @param int|null $lockMode Upstream type is LockMode|int|null (Doctrine\DBAL\LockMode is not stubbed).
         *
         * @return object|null The entity instance or NULL if the entity can not be found.
         * @phpstan-return ?T
         */
        public function find(mixed $id, int|null $lockMode = 0, int|null $lockVersion = null): object|null
        {
            return null;
        }

        /**
         * @phpstan-return list<T> The entities.
         */
        public function findAll(): array
        {
            return [];
        }

        /**
         * {@inheritDoc}
         *
         * @phpstan-param array<string, 'asc'|'desc'|'ASC'|'DESC'>|null $orderBy
         *
         * @phpstan-return list<T>
         */
        public function findBy(array $criteria, array|null $orderBy = null, int|null $limit = null, int|null $offset = null): array
        {
            return [];
        }
    }
}

namespace Doctrine\Bundle\DoctrineBundle\Repository {
    use Doctrine\ORM\EntityRepository;

    interface ServiceEntityRepositoryInterface {}

    /**
     * @template T of object
     * @template-extends EntityRepository<T>
     */
    class ServiceEntityRepository extends EntityRepository implements ServiceEntityRepositoryInterface {}
}

namespace Doctrine\DBAL {
    class Connection
    {
        public function beginTransaction(): void {}

        public function commit(): void {}
    }
}

namespace Doctrine\ORM\Mapping {
    use Attribute;

    interface MappingAttribute {}

    #[Attribute(Attribute::TARGET_PROPERTY)]
    final class OneToMany implements MappingAttribute
    {
        /**
         * @param class-string|null $targetEntity
         * @param string[]|null     $cascade
         * @phpstan-param 'LAZY'|'EAGER'|'EXTRA_LAZY' $fetch
         */
        public function __construct(
            public readonly string|null $targetEntity = null,
            public readonly string|null $mappedBy = null,
            public readonly array|null $cascade = null,
            public readonly string $fetch = 'LAZY',
            public readonly bool $orphanRemoval = false,
            public readonly string|null $indexBy = null,
        ) {}
    }

    #[Attribute(Attribute::TARGET_PROPERTY)]
    final class ManyToOne implements MappingAttribute
    {
        /**
         * @param class-string|null $targetEntity
         * @param string[]|null     $cascade
         * @phpstan-param 'LAZY'|'EAGER'|'EXTRA_LAZY' $fetch
         */
        public function __construct(
            public readonly string|null $targetEntity = null,
            public readonly array|null $cascade = null,
            public readonly string $fetch = 'LAZY',
            public readonly string|null $inversedBy = null,
        ) {}
    }

    #[Attribute(Attribute::TARGET_PROPERTY)]
    final class OneToOne implements MappingAttribute
    {
        /**
         * @param class-string|null  $targetEntity
         * @param array<string>|null $cascade
         * @phpstan-param 'LAZY'|'EAGER'|'EXTRA_LAZY' $fetch
         */
        public function __construct(
            public readonly string|null $targetEntity = null,
            public readonly string|null $mappedBy = null,
            public readonly string|null $inversedBy = null,
            public readonly array|null $cascade = null,
            public readonly string $fetch = 'LAZY',
            public readonly bool $orphanRemoval = false,
        ) {}
    }

    #[Attribute(Attribute::TARGET_PROPERTY)]
    final class ManyToMany implements MappingAttribute
    {
        /**
         * @param class-string  $targetEntity
         * @param string[]|null $cascade
         * @phpstan-param 'LAZY'|'EAGER'|'EXTRA_LAZY' $fetch
         */
        public function __construct(
            public readonly string $targetEntity,
            public readonly string|null $mappedBy = null,
            public readonly string|null $inversedBy = null,
            public readonly array|null $cascade = null,
            public readonly string $fetch = 'LAZY',
            public readonly bool $orphanRemoval = false,
            public readonly string|null $indexBy = null,
        ) {}
    }
}

namespace Doctrine\DBAL\Schema {
    class Schema {}
}

namespace Doctrine\Migrations {
    abstract class AbstractMigration
    {
        abstract public function up(\Doctrine\DBAL\Schema\Schema $schema): void;

        public function down(\Doctrine\DBAL\Schema\Schema $schema): void {}

        protected function addSql(string $sql, array $params = [], array $types = []): void {}

        protected function throwIrreversibleMigrationException(string|null $message = null): void {}
    }
}

namespace Doctrine\Common {
    class EventArgs {}
}

namespace Doctrine\Persistence\Event {
    /**
     * @template-covariant TObjectManager of \Doctrine\Persistence\ObjectManager
     */
    class LifecycleEventArgs extends \Doctrine\Common\EventArgs
    {
        /** @phpstan-param TObjectManager $objectManager */
        public function __construct(private readonly object $object, private readonly \Doctrine\Persistence\ObjectManager $objectManager) {}

        public function getObject(): object {}

        /** @phpstan-return TObjectManager */
        public function getObjectManager(): \Doctrine\Persistence\ObjectManager {}
    }
}

namespace Doctrine\ORM\Event {
    /** @extends \Doctrine\Persistence\Event\LifecycleEventArgs<\Doctrine\ORM\EntityManagerInterface> */
    final class PostPersistEventArgs extends \Doctrine\Persistence\Event\LifecycleEventArgs {}

    /** @extends \Doctrine\Persistence\Event\LifecycleEventArgs<\Doctrine\ORM\EntityManagerInterface> */
    final class PostUpdateEventArgs extends \Doctrine\Persistence\Event\LifecycleEventArgs {}
}

namespace Symfony\Bridge\Doctrine\Attribute {
    #[\Attribute(\Attribute::TARGET_CLASS | \Attribute::IS_REPEATABLE)]
    class AsEntityListener
    {
        public function __construct(
            public ?string $event = null,
            public ?string $method = null,
            public ?bool $lazy = null,
            public ?string $entityManager = null,
            public ?string $entity = null,
            public ?int $priority = null,
            public ?string $connection = null,
        ) {}
    }
}

namespace Doctrine\ORM\Mapping {
    #[\Attribute(\Attribute::TARGET_METHOD)]
    final class PrePersist implements MappingAttribute {}

    #[\Attribute(\Attribute::TARGET_METHOD)]
    final class PostUpdate implements MappingAttribute {}
}

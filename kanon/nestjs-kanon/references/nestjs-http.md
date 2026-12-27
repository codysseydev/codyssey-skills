---
paths:
  - 'src/modules/**/*.controller.ts'
  - 'src/**/*.pipe.ts'
  - 'src/**/*.guard.ts'
  - 'src/**/*.interceptor.ts'
  - 'src/**/*.filter.ts'
  - 'src/main.ts'
---

# NestJS: http

The HTTP edge of a NestJS app: controllers, pipes and validation, guards, interceptors and exception filters.

Severity: each entry ends with its keyword. **MUST** and **MUST NOT** are absolute. **SHOULD** and **SHOULD NOT** hold unless there is a concrete reason not to, and the reason is stated. **MAY** is optional. A `Check:` line names the guard-test row, the lint rule or the `tsc` option for a rule, where one exists.

## Controllers

- `NESTHTTP-001` **A route method returns its result and leaves the response object alone.** `@Res()` appears only as `@Res({ passthrough: true })`, for a cookie or a header that depends on the request. `@Next()` is not used. The status is set with `@HttpCode()`, and a file is returned as a `StreamableFile`. **MUST**.
  - Why: with a plain `@Res()` Nest stops sending what the method returns. A method that forgets `res.json()` leaves the client waiting until its timeout, and the result of a method that calls it no longer passes through the interceptors.
  - Check: guard row NESTHTTP-001 in `guard-rows.md`.
  - Source: NestJS documentation, Controllers https://docs.nestjs.com/controllers#library-specific-approach
  - From: new

## Global registration

- `NESTHTTP-002` **A global pipe, guard, interceptor or filter is an `APP_*` provider in `src/app.module.ts`.** That is `APP_PIPE`, `APP_GUARD`, `APP_INTERCEPTOR` or `APP_FILTER` from `@nestjs/core`. `useGlobalPipes()`, `useGlobalGuards()`, `useGlobalInterceptors()` and `useGlobalFilters()` are not called. **MUST**.
  - Why: a test that starts `AppModule` does not run `src/main.ts`. With the pipe registered there, the test app accepts a body that production rejects. The container also builds an `APP_*` provider, so a guard gets its dependencies, while `useGlobalGuards(new SessionGuard())` has to pass them by hand.
  - Check: Oxlint `no-restricted-properties`, with one entry for each of the four names, for example `{ "property": "useGlobalPipes", "message": "Register an APP_PIPE provider in src/app.module.ts." }`.
  - Source: NestJS documentation, Pipes https://docs.nestjs.com/pipes#global-scoped-pipes
  - From: new

## Pipes and validation

- `NESTHTTP-003` **Every input decorator carries a schema.** The Nest form of NHTTP-003: `@Body()`, `@Param()` and `@Query()` get `{ schema }`, with an object schema for the whole body, all path parameters or the whole query. `@Headers()` takes no schema, so a header goes through a decorator made with `createParamDecorator`, which does. `@Req()` is not used. The parameter type is the inferred type of that schema. **MUST**.
  - Why: the pipe lets a parameter without a schema through and reports nothing. `@Body() input: PlaceOrderInput` compiles, and the handler gets `totalInCents` as the string `"5"` together with every extra field the client sent. A schema for the whole object also gives each message the name of its field.

    ```ts
    // src/modules/orders/get-order/get-order.schema.ts
    import * as z from 'zod';

    export const getOrderSchema = z.object({ orderId: z.string().min(1) });
    export type GetOrderInput = z.infer<typeof getOrderSchema>;
    ```

    ```ts
    // src/shared/http/request-headers.decorator.ts
    import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
    import type { IncomingMessage } from 'node:http';

    // Used as @RequestHeaders({ schema: z.object({ 'idempotency-key': z.string().min(1) }) }).
    export const RequestHeaders = createParamDecorator(
      (_data: unknown, context: ExecutionContext) =>
        context.switchToHttp().getRequest<IncomingMessage>().headers,
    );
    ```
  - Check: guard row NESTHTTP-003 in `guard-rows.md`.
  - Source: NestJS documentation, Validation https://docs.nestjs.com/application/validation
  - From: NHTTP-003
- `NESTHTTP-004` **One global `StandardSchemaValidationPipe` parses the input.** It is the `APP_PIPE` of the app. It sets `validateCustomDecorators: true`, so that the schema of a custom decorator is used, and an `exceptionFactory` that throws `InputRejected`. The filter of NESTHTTP-009 turns that into the 422 with the body of NHTTP-009. **MUST**.
  - Why: by default the pipe answers 400 with a list of strings, and it skips custom decorators, so a header schema would do nothing. Without a registered pipe, no schema in any decorator is used, and Nest does not warn about it.

    ```ts
    // src/shared/http/input-pipe.ts
    import { StandardSchemaValidationPipe } from '@nestjs/common';

    type Issue = {
      readonly message: string;
      readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
    };

    export class InputRejected extends Error {
      constructor(readonly issues: readonly Issue[]) {
        super('The request is not valid.');
      }

      messagesByField(): Record<string, string[]> {
        const messages = new Map<string, string[]>();
        for (const issue of this.issues) {
          const first = issue.path?.[0];
          const field = String(typeof first === 'object' ? first.key : (first ?? 'request'));
          messages.set(field, [...(messages.get(field) ?? []), issue.message]);
        }
        return Object.fromEntries(messages);
      }
    }

    export const createInputPipe = (): StandardSchemaValidationPipe =>
      new StandardSchemaValidationPipe({
        validateCustomDecorators: true,
        exceptionFactory: (issues) => new InputRejected(issues),
      });
    ```
  - Check: a test that sends a wrong body to one route of the app and expects a 422.
  - Source: NestJS documentation, Validation https://docs.nestjs.com/application/validation
  - From: NHTTP-009
- `NESTHTTP-005` **class-validator is the one permitted swap for Zod.** A project that already has DTO classes may keep `ValidationPipe`, for all routes and not for a part of them. It is the `APP_PIPE`, with `whitelist: true`, `transform: true` and an `exceptionFactory` that leads to the same 422 body. Every DTO class is imported as a value. The guard row of NESTHTTP-003 is then left out, and so is the input type from `z.infer`. **MAY**.
  - Why: without `whitelist` every extra field the client sends reaches the handler. With `import type { PlaceOrderDto }` the pipe finds no class to check, and the body passes unchecked without an error.
  - Source: NestJS documentation, Validation https://docs.nestjs.com/application/validation
  - From: NHTTP-003

## Guards

- `NESTHTTP-006` **A guard decides whether the caller may use the route, and nothing else.** It checks the session or token, puts the verified principal on the request, or compares the role of the principal with the role the route asks for. It loads no order, changes nothing and reads no body. A guard that looks up the session takes a contract, and `AppModule` builds it from the facade of the module that owns the sessions: `{ provide: APP_GUARD, inject: [IdentityFacade], useFactory: (identity: IdentityFacade) => new SessionGuard(identity) }`. Whether the caller may touch this record is part of the lookup in the handler (NSEC-017). **MUST**.
  - Why: a guard runs only for HTTP, and before the pipes. "A shipped order cannot be cancelled" in a guard does not hold for the queue consumer that cancels orders, and the guard sees a body that no schema has checked.

    ```ts
    // src/shared/http/customer-id.decorator.ts
    import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

    export type AuthenticatedRequest = { customerId?: string };

    // The session guard sets customerId from the verified session (NHTTP-001).
    export const CustomerId = createParamDecorator((_data: unknown, context: ExecutionContext) => {
      const { customerId } = context.switchToHttp().getRequest<AuthenticatedRequest>();
      if (customerId === undefined) throw new Error('This route has no session guard.');
      return customerId;
    });
    ```
  - Source: NestJS documentation, Guards https://docs.nestjs.com/guards
  - From: NARCH-006

## Interceptors, middleware and decorators

- `NESTHTTP-007` **An interceptor logs, measures or wraps the response.** Wrapping means one envelope for all responses, such as `{ data: ... }`. The fields of a resource are named by the mapper that the controller calls (NHTTP-007), not by an interceptor and not by `ClassSerializerInterceptor`. A log line names its fields and holds no body (NSEC-020). **MUST**.
  - Why: `ClassSerializerInterceptor` sends every field that has no `@Exclude()`, so a new column on the entity goes to the client unless somebody remembers the decorator. An interceptor also starts before the pipes, so a body it logs is the raw input, with any password in it.
  - Source: NestJS documentation, Interceptors https://docs.nestjs.com/interceptors
  - From: NHTTP-007
- `NESTHTTP-008` **No business rule in a guard, a pipe, an interceptor, middleware or a decorator.** A decorator only attaches metadata or reads one value from the request, and it queries nothing. Middleware does work on the raw request before routing, such as a request id. A rule belongs in the domain code (NARCH-008). **MUST**.
  - Why: these classes run for an HTTP request and for no other entry point. A discount that an interceptor adds to the order is missing for every order that a script or a queue places, and nothing in the handler shows that it exists.
  - Source: NestJS documentation, Request lifecycle https://docs.nestjs.com/faq/request-lifecycle
  - From: NARCH-006

## Exception filters

- `NESTHTTP-009` **One global exception filter answers every error.** The Nest form of NHTTP-008, NHTTP-009 and NHTTP-010: a class with an empty `@Catch()`, registered as `APP_FILTER`. No other class has `@Catch()`, and `@UseFilters()` is not used. A status that Nest itself raises, such as 404 for an unknown route, is kept and gets a message of the project. One case departs from NHTTP-009: an empty body answers 422 and not 400, because the pipe gets `{}` or `undefined` for it, depending on the headers of the request, and cannot tell it from a wrong body. **MUST**.
  - Why: a second filter gives some errors another body. With two filters under `APP_FILTER`, the one registered last is asked first, so moving a line in `AppModule` can change the response of the API.

    ```ts
    // src/shared/http/error.filter.ts
    import {
      Catch,
      HttpException,
      Logger,
      type ArgumentsHost,
      type ExceptionFilter,
    } from '@nestjs/common';
    import { HttpAdapterHost } from '@nestjs/core';
    import { describeError } from '../describe-error.js';
    import { DomainError, type ErrorKind } from '../domain-error.js';
    import { InputRejected } from './input-pipe.js';

    type ErrorBody = { message: string; errors?: Record<string, string[]> };

    const statusByKind: Record<ErrorKind, number> = { not_found: 404, conflict: 409, forbidden: 403 };

    const messageByStatus: Partial<Record<number, string>> = {
      400: 'The request could not be read.',
      401: 'Please sign in.',
      403: 'You may not do this.',
      404: 'This address does not exist.',
      413: 'The request is too large.',
    };

    function answerTo(error: unknown): { status: number; body: ErrorBody } {
      if (error instanceof InputRejected) {
        return { status: 422, body: { message: error.message, errors: error.messagesByField() } };
      }
      if (error instanceof DomainError) {
        return { status: statusByKind[error.kind], body: { message: error.message } };
      }
      const status = error instanceof HttpException ? error.getStatus() : 500;
      return { status, body: { message: messageByStatus[status] ?? 'Something went wrong.' } };
    }

    @Catch()
    export class ErrorFilter implements ExceptionFilter {
      private readonly logger = new Logger(ErrorFilter.name);

      constructor(private readonly adapterHost: HttpAdapterHost) {}

      catch(error: unknown, host: ArgumentsHost): void {
        const { httpAdapter } = this.adapterHost;
        const response: unknown = host.switchToHttp().getResponse();
        const { status, body } = answerTo(error);
        if (status >= 500) this.logger.error(`The request failed\n${describeError(error)}`);
        if (httpAdapter.isHeadersSent(response)) httpAdapter.end(response);
        else httpAdapter.reply(response, body, status);
      }
    }
    ```
  - Check: guard row NESTHTTP-009 in `guard-rows.md`.
  - Source: NestJS documentation, Exception filters https://docs.nestjs.com/exception-filters
  - From: NHTTP-008
- `NESTHTTP-010` **Handlers and domain code throw domain errors, not Nest exceptions.** `NotFoundException`, `ConflictException` and the other `HttpException` classes appear only in guards, pipes and `src/shared/http/`. This is NHTTP-008 for Nest, and it overrides item 8 of the upstream conventions (clash list in `SKILL.md`). **MUST**.
  - Why: a queue consumer that starts the same handler gets an HTTP status it cannot use, and it cannot tell an order that does not exist from an order that is already shipped without comparing numbers. `throw new OrderNotFound()` says what happened, and the filter alone knows the status.
  - Check: guard row NESTHTTP-010 in `guard-rows.md`.
  - Source: Throw a Domain Exception, Not a Framework One https://codyssey.dev/quick-tips/throw-a-domain-exception-not-a-framework-one
  - From: NHTTP-008

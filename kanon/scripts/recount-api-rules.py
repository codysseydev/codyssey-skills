#!/usr/bin/env python3
"""Recount Symfony Kanon rules whose `rule` text names an external API (issue #265, step 1).
Usage: recount_api_rules.py [catalog.json]   (stdin if no path)"""
import json, re, sys

# Backticked spans that are Kanon project conventions, never counted.
DENY = [
    r"^(command|query|event)\.bus$", r"^[*{]\S*(Request|Resource|Result|Command|Query|Exception|Handler|Controller|ConsoleCommand|Job)\}?$",
    r"^\{Action\}", r"^\*", r"^modules\.php$", r"^<module>", r"^Framework\\+$", r"^(Billing|Orders)\\", r"/$",
    r"^\{module\}", r"^(Service|Repository|Action)\\", r"^(Lifecycle|Queries)/$", r"^QueryBus", r"^data$|^meta$|^links$",
    r"^(type|title|status|detail)$", r"^(async|void|readonly|final)$", r"^__invoke", r"^/api$",
    r"^(Order|OrderLine)", r"^Collection<int, OrderLine>$", r"^SELECT o, l FROM Billing",
]
# Backticked spans that are APIs: prefixes/patterns of external names.
ALLOW = [
    r"^#\[", r"::", r"^\$container->", r"^%env", r"^bin/console", r"^\\\w+", r"^\w+Interface$", r"^\w+Exception$",
    r"^\w+Stamp$", r"^\w+Subscriber$", r"^\w+Factory$", r"^\w+TestCase$", r"^\w+Response$", r"^\w+Connection$",
    r"^(Security|Voter|Assert|Collection|PHPUnit\\|Doctrine\\|HttpFoundation|HttpKernel|HttpClient|Messenger|Uid)",
    r"^(MockHttpClient|MockResponse|JsonMockResponse|SendEmailMessage|AbstractController|ServiceEntityRepository|EntityManager)",
    r"^(login_throttling|allow_no_handlers|retry_strategy|failure_transport|framework\.messenger\.\w+|validation|doctrine_transaction)$",
    r"^(access_control|PUBLIC_ACCESS|IS_AUTHENTICATED_FULLY|OBJECT_TO_POPULATE|ObjectMapper|ResetDatabase|FoundryExtension|Factories)$",
    r"^(getenv|getSubscribedServices|throwIrreversibleMigrationException|persist|flush|find|findAll|forward|orderBy|addOrderBy|where|down|get|"
    r"validate|assertSame|assertEmailCount|assertQueuedEmailCount|array_filter|getSent|final readonly( class)?|"
    r"\\\\?DATE_ATOM|ManyToOne|OneToMany|OneToOne|ManyToMany|ALLOW_EXTRA_ATTRIBUTES|DQL|QueryBuilder|EXISTS|COUNT|GROUP BY|SELECT NEW.*|"
    r"fetch: 'EAGER'|\$_ENV|\$_SERVER|getenv\(\)|\w+\(\))$", r"^\w+\(\)$", r"^(Test|Route|RateLimit)$", r"DATE_ATOM|DateTimeNormalizer|serializationContext|validationFailedStatusCode|^Connection$|^->value$", r"^(final readonly)",
    r"^(PersistentObjectFactory|InteractsWithMessenger|InMemoryTransport|zenstruck/\S+|DispatchAfterCurrentBusStamp|WithHttpStatus)",
]
# Plain-text (unbackticked) named components or framework behaviours.
PLAIN = [
    (r"Symfony Messenger", "Symfony Messenger"), (r"Webhook component", "Webhook component"),
    (r"RFC 7807 problem details shape Symfony emits", "RFC 7807 shape"), (r"Messenger wraps handler exceptions in HandlerFailedException", "HandlerFailedException wrapping"),
    (r"\bHandlerFailedException\b", "HandlerFailedException"), (r"\bVoter\b", "Voter"), (r"\bPest\b", "Pest"), (r"\bPHPUnit\b", "PHPUnit"),
    (r"\bDQL\b", "DQL"), (r"\bMockHttpClient\b", "MockHttpClient"), (r"\bUnrecoverableMessageHandlingException\b", "UnrecoverableMessageHandlingException"),
    (r"\bRecoverableMessageHandlingException\b", "RecoverableMessageHandlingException"), (r"\bDoctrine\b(?= (lifecycle|migration|association))", "Doctrine concept"),
    (r"\bMessenger buses\b", "Messenger buses (per-bus middleware)"),
]

def classify(span):
    """Return True (API), False (project convention) or None (unknown)."""
    if any(re.search(p, span) for p in DENY):
        return False
    if any(re.search(p, span) for p in ALLOW):
        return True
    return None

def main():
    raw = open(sys.argv[1]).read() if len(sys.argv) > 1 else sys.stdin.read()
    catalog = json.loads(raw)
    hits, unknown, total = [], {}, 0
    for section in catalog["sections"]:
        for entry in section["entries"]:
            if "id" not in entry:
                continue
            total += 1
            rule = entry["rule"]
            names = []
            for span in dict.fromkeys(re.findall(r"`([^`]+)`", rule)):
                verdict = classify(span)
                if verdict:
                    names.append(span)
                elif verdict is None:
                    unknown.setdefault(entry["id"], []).append(span)
            plain_text = re.sub(r"`[^`]+`", "", rule)
            names += [label for pattern, label in PLAIN if re.search(pattern, plain_text)]
            if names:
                hits.append((entry["id"], names))
    for rid, names in sorted(hits):
        print(f"{rid}\t{'; '.join(dict.fromkeys(names))}")
    print(f"TOTAL\t{len(hits)} of {total} rules")
    for rid, spans in sorted(unknown.items()):
        print(f"UNCLASSIFIED\t{rid}\t{spans}", file=sys.stderr)

if __name__ == "__main__":
    main()

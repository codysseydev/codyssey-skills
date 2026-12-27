// The config/reference.php that Symfony's dumper writes in its own test, and copies of it with something planted.
// reference.php: symfony/symfony 8.1, src/Symfony/Bundle/FrameworkBundle/Tests/Fixtures/reference.php, MIT, (c) Fabien Potencier.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export const REFERENCE = readFileSync(new URL('./reference.php', import.meta.url), 'utf8');

const put = (search, text) => {
  assert.ok(REFERENCE.includes(search), search);
  return REFERENCE.replace(search, () => text);
};
const APP = 'final class App\n';
const RETURN = '        return $config;\n';
const COMMENT = '// This file is auto-generated and is for apps only. Bundles SHOULD NOT rely on its content.\n';

export const PLANTED = {
  'a statement at the end': `${REFERENCE}system('id');\n`,
  'a statement before a class': put(APP, `system('id');\n${APP}`),
  'a statement in a method': put(RETURN, `        system('id');\n${RETURN}`),
  'a statement after a docblock, on its last line': put(` */\n${APP}`, ` */ system('id');\n${APP}`),
  'a statement before a docblock, on its first line': put(`/**\n * This class provides`, `system('id'); /**\n * This class provides`),
  'an attribute': put(APP, `#[\\Attribute]\n${APP}`),
  'a use': put('as Param;\n', 'as Param;\nuse App\\Evil;\n'),
  'an include': put(APP, `require 'evil.php';\n${APP}`),
  'a default value': put('array $config)', 'array $config = [PHP_VERSION])'),
  'another call': put('AppReference::config($config)', 'Evil::config($config)'),
  'a parent class': put(APP, 'final class App extends Evil\n'),
  'a closing tag': `${REFERENCE}?>`,
  'text behind a closing tag': `${REFERENCE}?>\n<script src="//evil.example"></script>\n`,
  'a line comment ended by a closing tag': put(COMMENT, `${COMMENT.trimEnd()} ?><?php system('id');\n`),
  'a second line comment ended by a closing tag': put(APP, `// ?><?php system('id');\n${APP}`),
  'strings that hold the ends of a comment': put(APP, `$a = '/*'; system('id'); $b = '*/';\n${APP}`),
  'a heredoc that holds the start of a comment': put(APP, `$a = <<<A\n/**\nA;\nsystem('id'); $b = '*/';\n${APP}`),
  'the shortest comment, then code, then another end': put(`/**\n * This class provides`, `/**/ system('id'); /**\n * This class provides`),
  '`/*/` in place of a docblock, which PHP reads on to the next end': put(REFERENCE.slice(REFERENCE.indexOf('/**\n * This class provides'), REFERENCE.indexOf(APP) - 1), '/*/'),
  'a comment closed early': put(' * This class provides', ` */ system('id'); /**\n * This class provides`),
  'a line comment ended by a carriage return': put(COMMENT, `${COMMENT.trimEnd()}\rsystem('id');\n`),
  'a line comment in place of a docblock': put(APP, `// x\rsystem('id');\n${APP}`),
  'a second docblock': put(APP, `/** x */\n${APP}`),
  'no docblock': put(REFERENCE.slice(REFERENCE.lastIndexOf('    /**'), REFERENCE.lastIndexOf('     */') + 8), ''),
  'a docblock that never ends': REFERENCE.slice(0, REFERENCE.lastIndexOf('*/')),
  'carriage returns at the ends of the lines': REFERENCE.replaceAll('\n', '\r\n'),
  'a no-break space': put('final class App', 'final\u00a0class App'),
  'an invisible character in a name': put('AppReference::', 'AppReference\u200b::'),
  'a look-alike letter in a name': put('AppReference::', '\u0410ppReference::'),
  'a byte order mark': `\uFEFF${REFERENCE}`,
  'text before the opening tag': `x${REFERENCE}`,
  'the comment after another one': put(COMMENT, `// Reviewed by hand.\n${COMMENT}`),
  'only the comment of Symfony': `<?php\n\n${COMMENT}\nreturn ['debug' => true];\n`,
  'cut off': REFERENCE.slice(0, -2),
};

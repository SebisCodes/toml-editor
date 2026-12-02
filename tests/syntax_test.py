"""The syntax checks of the data readers, in Node, no browser.

    python3 tests/syntax_test.py

For broken samples of JSON and YAML (and of TOML in the editor that reads it) the problems
each reader lists: the kind, the line and column of the start, the start of the message and
the text of the marked range (empty for a place at the end of a line). One run lists several errors where the format allows it, and a
valid document lists none. The same file is in the JSON, YAML and TOML editors.
Needs Node."""
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
JS = os.path.join(os.path.dirname(HERE), 'src', 'js')
failed = []

# A sample: name, code, and the expected problems as (kind, "line:column", marked text, message start).
JSON_CASES = [
    ('valid', '{"name": "John Doe", "city": "Springfield", "zip": 8000}', []),
    ('leading zero and escape', '{\n  "n": 01,\n  "s": "bad \\x escape"\n}\n', [
        ('error', '2:8', '01', 'A number cannot start with 0'),
        ('error', '3:13', '\\x', 'Unknown escape \\x in a string')]),
    ('many in one run', '{\n  "name": "John Doe"\n  "age": 30,,\n  "city": Springfield,\n  "ok": True,\n  "zip" 8000,\n  "tab": "a\tb",\n  "u": "\\u12"\n}\n', [
        ('error', '3:3', '"age"', 'A comma is missing between the entries'),
        ('error', '3:13', ',', 'One comma too many'),
        ('error', '4:11', 'Springfield', 'Unexpected "Springfield" - a string needs quotes'),
        ('error', '5:9', 'True', 'JSON writes true in small letters'),
        ('error', '6:9', '8000', 'A ":" is missing after the key "zip"'),
        ('error', '7:12', '\t', 'A tab inside a string'),
        ('error', '8:9', '\\u12', '\\u needs four hexadecimal digits')]),
    ('string open at the line end', '{\n  "a": "no end,\n  "b": 1\n}\n', [
        ('error', '2:8', '"no end,', 'This string is not closed before the end of the line')]),
    ('wrong closing bracket', '{\n  "a": {\n    "b": [1, 2\n  }\n}\n', [
        ('error', '4:3', '}', 'A "]" is missing before this "}" - the "[" on line 3 is never closed')]),
    ('stray bracket', '{"a": [1]], "b": 2}', [('error', '1:10', ']', 'This "]" has no opening "["')]),
    ('open at the end', '{"a": [1, {"b": 2', [
        ('error', '1:1', '{', 'This { is never closed'),
        ('error', '1:7', '[', 'This [ is never closed'),
        ('error', '1:11', '{', 'This { is never closed')]),
    ('missing values', '{"a": , "b"}', [
        ('error', '1:7', ',', 'A value is missing here'),
        ('error', '1:9', '"b"', 'A ":" and a value are missing after the key "b"')]),
    ('extra text', '{"a": 1}}\n', [('error', '1:9', '}', 'Extra text after the end of the data')]),
    ('comment never closed', '{"a": 1 /* note\n}', [('error', '1:9', '/*', 'This comment /* is never closed')]),
    ('JSON5 notes', "// note\n{a: +1, e: 's'}\n", [
        ('warn', '1:1', '// note', 'Comments are not part of plain JSON'),
        ('warn', '2:2', 'a', 'Keys without quotes are JSON5'),
        ('warn', '2:5', '+1', 'This number is written as in JSON5'),
        ('warn', '2:12', "'s'", 'Single quotes are JSON5')]),
    ('duplicate key', '{"a": 1, "a": 2}', [('warn', '1:10', '"a"', 'The key "a" is twice in this object')]),
]

YAML_CASES = [
    ('valid', 'name: John Doe\naddress:\n  street: 1 Main Street\n  city: Springfield\n', []),
    ('indented under a value', 'a:\n  b: 1\n   c: 2\nd: 3\n', [
        ('error', '3:4', 'c', 'This line is indented deeper than the line above')]),
    ('tab and open bracket', 'a:\n\tb: 1\nc: [1, 2\n', [
        ('error', '2:1', '\t', 'A tab is used for indentation'),
        ('error', '3:4', '[', 'This [ is never closed - a ] is missing')]),
    ('string never closed', 'a: 1\na: 2\nb: "open string\nc: 3\n', [
        ('warn', '2:1', 'a', 'The key "a" is twice in this mapping'),
        ('error', '3:4', '"open string', 'This string is never closed - a " is missing')]),
    ('one error per line', 'a: *nowhere\nb: {x: 1, y\n: : :\n', [
        ('error', '1:4', '*nowhere', 'The alias *nowhere has no anchor'),
        ('error', '2:4', '{', 'This { is never closed - a } is missing'),
        ('error', '3:3', ':', 'A mapping cannot start on the same line as its key')]),
    ('quote inside a quoted string', "a: 'it's'\n", [('error', '1:8', "s'", 'The string ends at the quote before this text')]),
    ('line without colon', 'key without colon\nb: 2\n', [('error', '1:1', 'key without colon', 'This line has no ":"')]),
    ('bad escape', 'a: "x\\qy"\n', [('error', '1:6', '\\q', 'Unknown escape \\q in a string')]),
    ('duplicate keys', 'name: John Doe\nname: Jane Doe\nf: {ab: 1, ab: 2}\n', [
        ('warn', '2:1', 'name', 'The key "name" is twice in this mapping'),
        ('warn', '3:12', 'ab', 'The key "ab" is twice in this mapping')]),
]

TOML_CASES = [
    ('valid', 'title = "Order"\n[customer]\nname = "John Doe"\ncity = "Springfield"\n', []),
    ('several in one run', 'title = "x"\nport = \nname = John Doe\nd = 2024-13-40\nn = 01\n', [
        ('error', '2:8', '', 'A value is missing after ='),
        ('error', '3:8', 'John Doe', '"John Doe" is no value'),
        ('error', '4:5', '2024-13-40', 'This date does not exist'),
        ('error', '5:5', '01', 'A number cannot start with 0')]),
    ('twice', 'a = 1\na = 2\n[t]\nx = 1\n[t]\ny = 2\n', [
        ('error', '2:1', 'a', 'The key "a" is defined twice - the first one is on line 1'),
        ('error', '5:2', 't', 'The table [t] is defined twice - the first one is on line 3')]),
    ('array never closed', '[a.b\nx = 1\narr = [1, 2,\ny = {a = 1, }\n', [
        ('error', '1:5', '', 'A "]" is missing after the table name'),
        ('error', '3:7', '[', 'This [ is never closed - a ] is missing'),
        ('error', '4:13', '}', 'A comma after the last entry of an inline table')]),
    ('escapes read on', 'a = "x\\qy\\u12z"\nb = 1\n', [
        ('error', '1:7', '\\q', 'Unknown escape \\q in a string'),
        ('error', '1:10', '\\u12', '\\u needs 4 hexadecimal digits')]),
    ('inline table over lines', 't = {a = 1,\n b = 2}\nc = 3\n', [
        ('error', '1:12', '', 'An inline table { } must stay on one line')]),
    ('multi-line string never closed', 's = """\nline\nk = 1\n', [('error', '1:5', '"""', 'This string is never closed - """ is missing')]),
]

NODE_SCRIPT = r"""
const [jsFolder, samplesFile] = process.argv.slice(1);
const samples = JSON.parse(require('fs').readFileSync(samplesFile, 'utf8'));
(async () => {
    const url = name => 'file://' + jsFolder + '/' + name;
    const core = await import(url('datatree-core.js?v=4'));
    await core.importYamlLibrary();
    const readers = {
        json: (await import(url('datatree-json.js'))).parseJson,
        yaml: (await import(url('datatree-yaml.js'))).parseYaml,
    };
    if (samples.toml.length) readers.toml = (await import(url('toml-read.js'))).parseToml;
    const result = {};
    for (const [format, codes] of Object.entries(samples)) result[format] = codes.map(code => readers[format](code).problems.map(p => [p.kind, p.pos, p.end ?? p.pos, p.msg]));
    console.log(JSON.stringify(result));
})();
"""


def check_that(ok, text):
    """Prints one result line and notes a failure.

    Args:
        ok (bool): True when the check holds.
        text (str): what is checked.

    Returns:
        None: the result is printed and a failure is noted.
    """
    print(('ok    ' if ok else 'FAIL  ') + text, flush=True)
    if not ok:
        failed.append(text)


def get_place(code, offset):
    """Returns the 1-based line and column of an offset.

    Args:
        code (str): the code.
        offset (int): the offset.

    Returns:
        str: "line:column".
    """
    before = code[:offset].split('\n')
    return f'{len(before)}:{len(before[-1]) + 1}'


def run_readers(samples):
    """Runs the readers in Node on the samples of each format.

    Args:
        samples (dict[str, list[str]]): format -> codes.

    Returns:
        dict[str, list[list]]: format -> for each code its problems as [kind, pos, end, msg].
    """
    with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False, encoding='utf-8') as file:
        json.dump(samples, file)
    try:
        run = subprocess.run(['node', '-e', NODE_SCRIPT, JS, file.name], capture_output=True, text=True, timeout=120)
    finally:
        os.unlink(file.name)
    if run.returncode:
        print(run.stderr[-2000:])
        sys.exit(1)
    return json.loads(run.stdout)


def check_cases(format_name, cases, results):
    """Compares the problems of each sample with the expected ones.

    Args:
        format_name (str): "json", "yaml" or "toml".
        cases (list[tuple]): the samples with their expected problems.
        results (list[list]): the problems the reader listed for each sample.

    Returns:
        None: one result line per sample.
    """
    for (name, code, expected), problems in zip(cases, results):
        found = [(kind, get_place(code, pos), code[pos:end], msg) for kind, pos, end, msg in problems]
        same = len(found) == len(expected) and all(
            got[0] == want[0] and got[1] == want[1] and got[2] == want[2] and got[3].startswith(want[3]) for got, want in zip(found, expected))
        check_that(same, f'{format_name} {name}: {len(expected)} problems at their place' + ('' if same else f'\n      got {found}'))


has_toml = os.path.exists(os.path.join(JS, 'toml-read.js'))
results = run_readers({'json': [c[1] for c in JSON_CASES], 'yaml': [c[1] for c in YAML_CASES],
                       'toml': [c[1] for c in TOML_CASES] if has_toml else []})
check_cases('json', JSON_CASES, results['json'])
check_cases('yaml', YAML_CASES, results['yaml'])
if has_toml:
    check_cases('toml', TOML_CASES, results['toml'])
print('\n' + (f'{len(failed)} failed' if failed else 'all passed'))
sys.exit(1 if failed else 0)

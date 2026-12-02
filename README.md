# NodeFlow 1.0.1

*Think clearly. Build freely.*

NodeFlow is a small, readable programming language and a mobile-friendly editor for it, written in plain HTML, CSS and JavaScript. It runs entirely in your browser: no install, no account, no server and no network. It was built to be used on a phone.

It has variables, numbers, strings, booleans and null, arrays and objects, `if` / `while` / `for` with `break` and `continue`, functions with closures and recursion, a standard library of 28 functions, modules across several files, a debugger, and a project system that saves in your browser.

> **Status.** This is the first stable release. Read the [release checklist](#10-release-checklist) for exactly what has and has not been verified, and the [known limitations](#12-known-limitations-and-future-work).

## Contents

1. [Quick start](#1-quick-start)
2. [Running NodeFlow locally and hosting it](#2-running-nodeflow-locally-and-hosting-it)
3. [Using the editor](#3-using-the-editor)
4. [Backing up your work](#4-backing-up-your-work)
5. [Language reference](#5-language-reference)
6. [Standard library reference](#6-standard-library-reference)
7. [Example programs](#7-example-programs)
8. [Limits](#8-limits)
9. [Testing](#9-testing)
10. [Release checklist](#10-release-checklist)
11. [Security notes](#11-security-notes)
12. [Known limitations and future work](#12-known-limitations-and-future-work)
13. [Changelog](#13-changelog)
14. [Implementation inventory](#14-implementation-inventory)

## 1. Quick start

NodeFlow is exactly three files that must stay in the same folder:

| File | What it is |
|---|---|
| `index.html` | the page and its dialogs |
| `style.css` | the dark theme and layout |
| `script.js` | the language (lexer, parser, interpreter), the debugger, the project system and the editor |

1. Put the three files in one folder (for example `NodeFlow`).
2. Open `index.html` in Chrome (on Android: in a file manager choose *Open with Chrome*, or use the preview button of a code editor such as Acode).
3. Tap **Run**. The starter program prints `Hello, NodeFlow!`.

Your first program:

```
flow "My first program"
let name = "NodeFlow"
say "Hello, " + name + "!"
for n in [1, 2, 3] {
    say n * n
}
```

It prints:

```
Hello, NodeFlow!
1
4
9
```

## 2. Running NodeFlow locally and hosting it

- **On Android:** keep the folder anywhere on the phone. Opening `index.html` directly from a file manager works; NodeFlow uses no service worker, so it does not need HTTPS or a local server. If your file manager cannot open it in a browser, a code editor with a preview (Acode) can.
- **On a computer:** double-click `index.html`. Nothing needs to be installed.
- **To publish it for free:** upload the three files to a static host such as Cloudflare Pages, Netlify Drop or GitHub Pages. NodeFlow makes no network requests, so it works offline once loaded.
- **Where your data lives:** projects and the autosaved working copy are kept in the browser, separately for each address (origin) the page is opened from. Opening the same files from a different address, or from `file://` in a different browser, shows a different, empty set of projects. Use *Export project file* to move work between them.
- **Browsers:** developed and checked on Chrome for Android. Other modern browsers should work but have **not** been verified.

## 3. Using the editor

| Control | What it does |
|---|---|
| **Run** | runs the project's *main* file (the file marked `main` in the explorer). A **Stop** button appears while a program is running and ends it at once. |
| **Run file** | runs the file that is open in the editor, whatever the main file is |
| **Debug** | runs the main file under the debugger: breakpoints (tap a line number), Continue, Pause, Step over / into / out, Stop, Restart, and tabs for Variables, Stack, Trace and Breakpoints |
| **Files** | opens the project explorer: switch, Rename, Delete, Set as main, Run file; unsaved files are marked |
| **New file** | adds a file to the project (folders such as `lib/tools.nf` are allowed) |
| **Open** | opens a saved project (and lists single files saved by early versions) |
| **Save** | saves the project in this browser; asks before overwriting a project of the same name |
| **Download** | saves the open file as a `.nf` text file |
| **Import** | reads a project export (`.json`) or adds a `.nf` file to the project |
| **Project** | rename the project, start a new one, save, export, import |
| **Examples** | adds a single-file example to your project, or opens the multi-file sample project |
| **Help** | the searchable language and library reference; every example can be run in place |
| **Run Tests** | runs the whole built-in test suite and shows passes, failures and details |
| **Settings** | the step limit (1,000 to 5,000,000) |

The editor autosaves your working copy as you type and whenever the page is hidden. While a program is running or being debugged the code is read-only and files cannot be added, renamed or deleted.

## 4. Backing up your work

Browser storage is convenient but a browser can clear it (clearing site data, low storage, uninstalling the browser). Keep backups of anything important:

1. **Project export (recommended).** *Project*, then *Export project file*, downloads one `.json` file with every source file. Keep it in cloud storage or send it to yourself. To restore, tap *Import* and choose the file; NodeFlow validates it before accepting it.
2. **Single files.** *Download* saves the open file as a plain `.nf` text file.
3. **The application itself.** Copy the three files (`index.html`, `style.css`, `script.js`) somewhere safe. Nothing else is needed to run NodeFlow.
4. **Use one tab at a time.** The autosaved working copy is shared by all tabs of the same address; NodeFlow warns when another tab changes it.

## 5. Language reference

Generated from the same table that powers *Help*; every example below is executed by the test suite and prints exactly what is shown.

### Program structure and comments

A program is a list of statements run from top to bottom. An optional first line, flow "Title", names the program (the title must be a string).

// starts a comment that runs to the end of the line.

A statement ends at the end of its line, so an expression does not carry on to the next line. It does carry on when the line ends with an operator, or when it is inside ( ), [ ], { } or the arguments of a call. Several statements may share one line.

Example:

```
flow "Structure"
// comments run to the end of the line
let total = 1 +
    2
say total
say (4
    + 5)
```

Prints:

```
3
9
```

### Variables and reassignment

let name = value creates a variable in the current scope. name = value changes an existing variable.

Declaring the same name twice in one scope is a NameError, and so is assigning to a name that was never declared with let. Names use letters, digits and _, and cannot start with a digit.

Reserved words (they cannot be names): flow let say if else while for in break continue fun return import export true false null and or not.

Example:

```
let count = 1
count = count + 1
let name = "Ada"
say name + " " + count
```

Prints:

```
Ada 2
```

### Numbers and arithmetic

Numbers are 64-bit floating point. + - * / % are add, subtract, multiply, divide and remainder; the remainder takes the sign of the left side. Dividing or taking a remainder by zero is a RuntimeError. Unary minus works on numbers.

Numbers print with up to 12 significant digits and no trailing zeros. Because they are floating point, 0.1 + 0.2 prints as 0.3 but is not equal to 0.3. Compare with a tolerance instead. A number is always finite: a literal or a result too large for a number (overflow) is an error, never Infinity or NaN.

Example:

```
say 7 / 2
say 7 % 3
say -7 % 3
say 0.1 + 0.2
say 0.1 + 0.2 == 0.3
say abs(0.1 + 0.2 - 0.3) < 0.000001
```

Prints:

```
3.5
1
-1
0.3
false
true
```

### Operator precedence

From the tightest binding to the loosest: calls, indexing and property access ( ) [ ] . then unary minus, then * / %, then + -, then < > <= >=, then == !=, then not, then and, then or.

Binary operators group from the left, so 10 - 4 - 3 is (10 - 4) - 3. Parentheses always win. Note that not binds more loosely than comparison: not 1 < 2 means not (1 < 2).

Example:

```
say 10 - 4 - 3
say 2 + 3 * 4 - 1
say -2 * 3
say not 1 < 2 or 3 < 4
say 1 < 2 == true
```

Prints:

```
3
13
-6
true
true
```

### Strings

Write strings in double or single quotes on one line. Escapes: \n \t \r \\ \" \'. Any other escape is a LexicalError. Strings are immutable and cannot be indexed; use split to get the letters.

+ joins text: if either side is a string, the other side is converted the way say would print it (numbers, true, false, null, arrays, objects). If neither side is a string, both must be numbers.

Strings compare with < > <= >= against other strings, and == compares the text exactly.

Example:

```
let name = 'Ada'
say "Hello, " + name + "!"
say "Line 1\nLine 2"
say "Score: " + 95 + " " + true + " " + null
say "apple" < "banana"
```

Prints:

```
Hello, Ada!
Line 1
Line 2
Score: 95 true null
true
```

### Comparisons, equality and logic

< > <= >= compare two numbers or two strings; mixing types is a TypeError. == and != never convert: 1 == "1" is false. Arrays, objects and functions are equal only if they are the very same value (identity), so [1] == [1] is false.

Conditions and the operands of and, or and not must be real booleans: there is no "truthiness", so if 1 { } is a TypeError. and / or stop at the first answer (short-circuit) and always give true or false.

Example:

```
say 1 == "1"
say [1] == [1]
let a = [1]
let b = a
say a == b
say false and 1 / 0 > 0
say true or 1 / 0 > 0
say null == null
```

Prints:

```
false
false
true
false
true
true
```

### Conditions: if, else if, else

if condition { ... } else if condition { ... } else { ... }. The braces are required and the opening { stays on the same line. Each block has its own scope.

Example:

```
let score = 75
if score >= 90 {
    say "A"
} else if score >= 70 {
    say "C or better"
} else {
    say "Keep going"
}
```

Prints:

```
C or better
```

### while loops

while condition { ... } repeats while the condition is true. Every pass counts towards the step limit, so a loop that never ends is stopped with a ResourceLimitError instead of freezing the browser.

Example:

```
let n = 3
while n > 0 {
    say n
    n = n - 1
}
say "liftoff"
```

Prints:

```
3
2
1
liftoff
```

### for loops, break and continue

for name in array { ... } runs the block once for each element, in order (an empty array runs it zero times). The array is evaluated once and the loop walks a snapshot, so push inside the loop does not make it longer. The loop variable exists only inside the loop. Only arrays can be looped over: use keys(object) to loop over an object.

break leaves the nearest loop and continue skips to its next pass, in both for and while. They are only allowed directly inside a loop (not in a function body, even one declared inside a loop).

Example:

```
for n in [1, 2, 3, 4, 5, 6] {
    if n % 2 == 0 {
        continue
    }
    if n > 4 {
        break
    }
    say n
}
```

Prints:

```
1
3
```

### Functions

fun name(a, b) { ... } declares a function; return value gives a result, and a function that ends without return (or with a bare return) gives null. The number of arguments must match exactly: there are no default values.

A function is a value and can be stored, passed and returned. It runs in the scope where it was declared, so it can read and change the variables around it (closures). A function exists from the moment its declaration runs, so declare it before calling it. Calls may nest up to 100 deep; deeper recursion is a ResourceLimitError.

Example:

```
fun add(a, b) {
    return a + b
}
fun makeCounter() {
    let count = 0
    fun next() {
        count = count + 1
        return count
    }
    return next
}
say add(2, 3)
let counter = makeCounter()
say counter()
say counter()
```

Prints:

```
5
1
2
```

### Arrays and indexing

[1, "two", [3]] makes an array of any values. Indexes start at 0 and must be whole numbers from 0 to length - 1; there are no negative indexes, and reading or writing outside that range is an IndexError (use push to add). Arrays are mutable and shared: let b = a gives two names for one array, and a function that changes its argument changes the caller's array.

Example:

```
let scores = [72, 85, 91]
scores[0] = 100
push(scores, 64)
say scores
say scores[length(scores) - 1]
let copy = scores
copy[1] = 0
say scores[1]
say [[1, 2], [3, 4]][1][0]
```

Prints:

```
[100, 85, 91, 64]
64
0
3
```

### Objects and property access

{name: "Ada", age: 20} makes an object. Keys are names (keywords are allowed) or strings, and a repeated key is a ParseError. Read with object.name or object["name"]; assign with object.name = value, which creates the property if it is new. Reading a missing property is a KeyError (check with has first). Using . on anything that is not an object is a TypeError.

Objects are mutable and shared, exactly like arrays, and == compares them by identity. A { that starts an expression is an object; the { after if, while, for, else or a function header is always a block.

Example:

```
let student = {name: "Ada", scores: [90, 85]}
student.age = 20
student["city"] = "Lagos"
say student.name + " " + student.age
say student
say has(student, "email")
say keys(student)
```

Prints:

```
Ada 20
{name: "Ada", scores: [90, 85], age: 20, city: "Lagos"}
false
["name", "scores", "age", "city"]
```

### Scope and mutability

Every { } block, every function call and every for-loop variable gets its own scope that can see the scopes around it; an inner let hides an outer one without changing it. Each file (module) has its own top-level scope.

Numbers, strings, booleans and null are copied when assigned or passed. Arrays and objects are shared references, so changing one through any name changes it everywhere it is visible.

Example:

```
let level = "module"
fun show() {
    let level = "function"
    if true {
        let level = "block"
        say level
    }
    say level
}
show()
say level
```

Prints:

```
block
function
module
```

### Errors and messages

There is no try/catch: an error ends the program, so check values first (has, length, type, toNumber on checked text). Every error shows a category, a message, the file, the line and the column, and lists the calls (or imports) it passed through.

Categories: LexicalError (bad characters, strings, escapes, numbers), ParseError (invalid syntax), RuntimeError (kinds NameError, TypeError, ArgumentError, IndexError, KeyError, ImportError) and ResourceLimitError (a limit was reached). Messages follow fixed patterns, for example "Undefined variable 'x'", "add() expects 2 argument(s) but got 1" and "upper() argument 1 must be a string but got number".

Example:

```
let items = [1, 2]
say items[5]
```

Stops with a `IndexError` at line 2.

### Limits

Every run is bounded: 200,000 evaluation steps (changeable in Settings), 5 seconds of running time, 100 nested calls, 1,000 nested expression evaluations, 100 levels of nesting in the source, 200,000 characters per file, 10,000 elements in an array, 10,000 properties in an object, 1,000,000 characters in a string, 2,000 lines of output, 50 modules and 50 files per project.

When a limit is reached the program stops with a ResourceLimitError that names the limit. The limits live in one place, the LIMITS object at the top of script.js.

Run works in short slices so the page stays responsive: a Stop button appears next to Run while a program is running, and it ends the program at once. Time spent waiting between slices does not count towards the 5 second limit.

Example:

```
fun forever(n) {
    return forever(n + 1)
}
say forever(0)
```

Stops with a `LimitError`.

### Imports and exports

export fun name(...) { ... } and export let name = value publish a name from a file; import { a, b } from "path.nf" brings names in. Both belong at the top level of a file. Paths are relative to the importing file ("../x.nf" goes up a folder, a leading / starts at the project root), must end in .nf, and cannot leave the project.

A module runs once, before the file that imports it. Each module has its own scope; importers receive the value an export had when its module finished (numbers and strings are copies, arrays, objects and functions are shared). A missing module or name, a repeated export or import name, and a circular import are errors that name the file and line.

File `math.nf`:

```
export fun square(n) {
    return n * n
}
export let TAU = 6.28318
```

File `main.nf` (main):

```
import { square, TAU } from "math.nf"
say square(7)
say TAU
```

Prints:

```
49
6.28318
```

### Projects and files

A project is a name, up to 50 .nf files (folders such as lib/tools.nf are allowed) and one main file, which Run starts. Files opens the explorer: tap a file to edit it; Rename, Delete, Set as main and Run file act on the selected file. Edits in every file are kept while you switch, and changed files are marked unsaved.

Save keeps the project in this browser (IndexedDB, or localStorage if that is missing) and asks before overwriting a project of the same name; your working copy is also autosaved. Project, then Export project file, downloads one .json file with every source file, and Import reads it back after validating it. Download saves only the open file. Browser storage can be cleared by the browser, so keep an exported copy of anything important.

### The debugger

Debug runs the main file under the debugger with the same interpreter as Run. Tap a line number to set or remove a breakpoint (it moves to the next line that holds a statement). Continue runs to the next breakpoint, Pause stops a running program, Step over runs the current statement without stopping inside calls, Step into stops inside a called function, Step out runs until the function returns, Stop ends the program and Restart begins again.

While paused, Variables shows the real values (local scopes, then outer scopes) of the frame chosen in Stack; Trace lists the last 500 events; Breakpoints lists every breakpoint. On an error the debugger pauses on it so you can inspect the failing code, then reports it. The code is read-only while a session runs. Debugging uses the same limits as Run.

## 6. Standard library reference

There are 25 documented entries covering 28 built-in functions (including the older names `len`, `str` and `num`). Every example is executed by the test suite.

### Strings

#### `length(value)`

Number of characters in a string, or number of elements in an array.

**Arguments**

- `value`: a string or an array

**Returns:** a number.

**Older name:** `len` (same function).

**Details and edge cases**

- Characters are UTF-16 units, so an emoji counts as 2.
- length("") and length([]) are 0.
- Any other type is a TypeError. len is the older name for this function.

Example:

```
say length("NodeFlow")
say length([4, 5, 6])
say length("")
```

Prints:

```
8
3
0
```

#### `upper(text)`

The text in upper case.

**Arguments**

- `text`: a string

**Returns:** a new string.

**Details and edge cases**

- upper("") is "". Strings only.

Example:

```
say upper("node flow")
```

Prints:

```
NODE FLOW
```

#### `lower(text)`

The text in lower case.

**Arguments**

- `text`: a string

**Returns:** a new string.

**Details and edge cases**

- lower("") is "". Strings only.

Example:

```
say lower("NodeFLOW")
```

Prints:

```
nodeflow
```

#### `trim(text)`

The text without spaces, tabs and line breaks at both ends.

**Arguments**

- `text`: a string

**Returns:** a new string.

**Details and edge cases**

- A string of only spaces becomes "". Strings only.

Example:

```
say "[" + trim("  hi  ") + "]"
```

Prints:

```
[hi]
```

#### `contains(text, search)`

Whether one string occurs inside another.

**Arguments**

- `text`: the string to search in
- `search`: the string to look for

**Returns:** true or false.

**Details and edge cases**

- Case-sensitive. An empty search is always found. Both arguments must be strings; arrays are not supported.

Example:

```
say contains("NodeFlow", "Flow")
say contains("NodeFlow", "flow")
```

Prints:

```
true
false
```

#### `startsWith(text, prefix)`

Whether a string begins with a prefix.

**Arguments**

- `text`: a string
- `prefix`: a string

**Returns:** true or false.

**Details and edge cases**

- Case-sensitive. An empty prefix is always true.

Example:

```
say startsWith("NodeFlow", "Node")
say startsWith("NodeFlow", "flow")
```

Prints:

```
true
false
```

#### `endsWith(text, suffix)`

Whether a string ends with a suffix.

**Arguments**

- `text`: a string
- `suffix`: a string

**Returns:** true or false.

**Details and edge cases**

- Case-sensitive. An empty suffix is always true.

Example:

```
say endsWith("report.nf", ".nf")
say endsWith("report.nf", ".js")
```

Prints:

```
true
false
```

#### `replace(text, search, replacement)`

Replaces every occurrence of one string with another.

**Arguments**

- `text`: a string
- `search`: a non-empty string
- `replacement`: a string

**Returns:** a new string.

**Details and edge cases**

- Case-sensitive and plain text: "." and "$" have no special meaning.
- An empty search is an ArgumentError. A result longer than 1,000,000 characters is a ResourceLimitError.

Example:

```
say replace("a-b-c", "-", "+")
say replace("banana", "an", "")
```

Prints:

```
a+b+c
ba
```

#### `split(text, separator)`

Cuts a string into an array of pieces at each separator.

**Arguments**

- `text`: a string
- `separator`: a string

**Returns:** an array of strings.

**Details and edge cases**

- An empty separator gives one piece per character. split("", ",") is [""] and split("", "") is []. More than 10,000 pieces is a ResourceLimitError.

Example:

```
say split("a,b,c", ",")
say split("abc", "")
```

Prints:

```
["a", "b", "c"]
["a", "b", "c"]
```

#### `join(array, separator)`

Joins the elements of an array into one string with a separator between them.

**Arguments**

- `array`: an array of strings, numbers, booleans or null
- `separator`: a string

**Returns:** a string.

**Details and edge cases**

- Elements are written the way say would print them. A nested array, object or function is a TypeError. join([], ",") is "".

Example:

```
say join(["a", "b", "c"], "-")
say join([1, 2, 3], ", ")
```

Prints:

```
a-b-c
1, 2, 3
```

### Numbers

#### `abs(number)`

The distance of a number from zero.

**Arguments**

- `number`: a number

**Returns:** a number.

**Details and edge cases**

- Numbers only.

Example:

```
say abs(-7.5)
say abs(3)
```

Prints:

```
7.5
3
```

#### `floor(number)`

The largest whole number that is not above the value.

**Arguments**

- `number`: a number

**Returns:** a whole number.

**Details and edge cases**

- floor(-2.1) is -3 (towards smaller numbers).

Example:

```
say floor(2.9)
say floor(-2.1)
```

Prints:

```
2
-3
```

#### `ceil(number)`

The smallest whole number that is not below the value.

**Arguments**

- `number`: a number

**Returns:** a whole number.

**Details and edge cases**

- ceil(-2.9) is -2 (towards larger numbers).

Example:

```
say ceil(2.1)
say ceil(-2.9)
```

Prints:

```
3
-2
```

#### `round(number, digits)`

Rounds a number to a whole number or to a number of decimal places.

**Arguments**

- `number`: a number
- `digits`: optional: decimal places, a whole number from 0 to 15 (default 0)

**Returns:** a number.

**Details and edge cases**

- Halves round away from zero: 2.5 gives 3 and -2.5 gives -3. Invalid digits are an ArgumentError.

Example:

```
say round(2.5)
say round(-2.5)
say round(3.14159, 2)
```

Prints:

```
3
-3
3.14
```

#### `min(a, b)`

The smaller of two numbers.

**Arguments**

- `a`: a number
- `b`: a number

**Returns:** a number.

**Details and edge cases**

- Exactly two numbers; use a loop for more.

Example:

```
say min(4, 9)
say min(-1, -5)
```

Prints:

```
4
-5
```

#### `max(a, b)`

The larger of two numbers.

**Arguments**

- `a`: a number
- `b`: a number

**Returns:** a number.

**Details and edge cases**

- Exactly two numbers; use a loop for more.

Example:

```
say max(4, 9)
say max(2.5, 2)
```

Prints:

```
9
2.5
```

#### `sqrt(number)`

The square root of a number.

**Arguments**

- `number`: a number that is 0 or more

**Returns:** a number.

**Details and edge cases**

- A negative number is an ArgumentError.

Example:

```
say sqrt(144)
say round(sqrt(2), 4)
```

Prints:

```
12
1.4142
```

#### `pow(base, exponent)`

A number raised to a power.

**Arguments**

- `base`: a number
- `exponent`: a number

**Returns:** a number.

**Details and edge cases**

- pow(0, 0) is 1. A result that is not a finite number is an ArgumentError, for example pow(10, 400), pow(0, -1) or pow(-8, 0.5).

Example:

```
say pow(2, 10)
say pow(9, 0.5)
say pow(2, -2)
```

Prints:

```
1024
3
0.25
```

### Arrays

#### `push(array, value)`

Adds a value to the end of an array, in place.

**Arguments**

- `array`: an array
- `value`: any value

**Returns:** the new length of the array.

**Details and edge cases**

- The array itself changes (arrays are shared). An array can hold at most 10,000 elements.

Example:

```
let a = [1]
say push(a, 2)
say a
```

Prints:

```
2
[1, 2]
```

#### `pop(array)`

Removes the last element of an array and returns it.

**Arguments**

- `array`: an array

**Returns:** the removed value.

**Details and edge cases**

- Popping an empty array is an IndexError, so check length first.

Example:

```
let a = [1, 2, 3]
say pop(a)
say a
```

Prints:

```
3
[1, 2]
```

### Objects

#### `keys(object)`

The names of an object's properties, in the order they were added.

**Arguments**

- `object`: an object

**Returns:** an array of strings.

**Details and edge cases**

- keys({}) is [].

Example:

```
say keys({b: 1, a: 2})
say keys({})
```

Prints:

```
["b", "a"]
[]
```

#### `has(object, key)`

Whether an object has a property with that name.

**Arguments**

- `object`: an object
- `key`: a string

**Returns:** true or false.

**Details and edge cases**

- Use it before reading a property that might be missing.

Example:

```
let o = {name: "Ada"}
say has(o, "name")
say has(o, "age")
```

Prints:

```
true
false
```

### Type conversion

#### `toString(value)`

Any value as text, exactly as say prints it.

**Arguments**

- `value`: any value

**Returns:** a string.

**Older name:** `str` (same function).

**Details and edge cases**

- Strings inside arrays and objects are shown in quotes. str is the older name for this function.

Example:

```
say toString(42) + "!"
say toString([1, "a"])
say toString(null)
```

Prints:

```
42!
[1, "a"]
null
```

#### `type(value)`

The name of a value's type.

**Arguments**

- `value`: any value

**Returns:** one of "number", "string", "boolean", "null", "array", "object", "function".

**Details and edge cases**

- Built-in and user-defined functions are both "function".

Example:

```
say type(1)
say type("a")
say type(true)
say type(null)
say type([])
say type({})
say type(length)
```

Prints:

```
number
string
boolean
null
array
object
function
```

#### `toNumber(value)`

Converts text to a number.

**Arguments**

- `value`: a number or a string of decimal digits

**Returns:** a number.

**Older name:** `num` (same function).

**Details and edge cases**

- A number is returned unchanged. Text may have a sign, a fraction and an exponent, and surrounding spaces are ignored: "42", " 3.5 ", "-2", ".5", "1e3".
- Anything else is an ArgumentError, including "", "abc", "1,5", "0x10", booleans, null, arrays and objects. num is the older name for this function.

Example:

```
say toNumber("42") + 1
say toNumber(" 3.5 ")
say toNumber("1e3")
```

Prints:

```
43
3.5
1000
```

Also listed under more than one heading: `length`, `split`, `join` and `toString` appear under Strings and Arrays or Type conversion in the in-app Help.

## 7. Example programs

All 19 examples are available under **Examples** in the app. Each one is run by the test suite and prints exactly the output shown.

### Hello World

Printing with say, strings, comments and a flow title.

```
flow "Hello World"

say "Hello, NodeFlow!"
say "Think clearly. Build freely."
```

Prints:

```
Hello, NodeFlow!
Think clearly. Build freely.
```

### Arithmetic calculator

Arithmetic operators, parentheses, precedence and unary minus.

```
flow "Arithmetic"

let a = 12
let b = 5

say "Sum: " + (a + b)
say "Difference: " + (a - b)
say "Product: " + a * b
say "Quotient: " + a / b
say "Remainder: " + a % b
say "Precedence: " + (2 + 3 * 4)
say "Parentheses: " + (2 + 3) * 4
say "Unary minus: " + -a
```

Prints:

```
Sum: 17
Difference: 7
Product: 60
Quotient: 2.4
Remainder: 2
Precedence: 14
Parentheses: 20
Unary minus: -12
```

### Variables and strings

let, joining text, escape sequences, and length. HTML in text is printed literally.

```
flow "Variables"

let name = "NodeFlow"
let version = 0.1
let ready = true

say "Welcome to " + name
say "Version " + version
say "Ready: " + ready
say "Name length: " + len(name)
say "Quote: \"hello\""
say "Column A\tColumn B"
say "<b>tags stay literal</b>"
```

Prints:

```
Welcome to NodeFlow
Version 0.1
Ready: true
Name length: 8
Quote: "hello"
Column A	Column B
<b>tags stay literal</b>
```

### Conditions

if / else if / else with and, or and not.

```
flow "Conditions"

let score = 75

if score >= 90 {
    say "Excellent"
} else if score >= 50 and score < 90 {
    say "Passed"
} else {
    say "Try again"
}

say not (score == 75)
say score != 75 or score > 70
```

Prints:

```
Passed
false
true
```

### Loops

while loops with a counter and a running total.

```
flow "Loops"

let count = 0
while count < 3 {
    say "count is " + count
    count = count + 1
}

let total = 0
let n = 1
while n <= 10 {
    total = total + n
    n = n + 1
}
say "Sum of 1 to 10: " + total
```

Prints:

```
count is 0
count is 1
count is 2
Sum of 1 to 10: 55
```

### Functions

Functions, parameters, return values and recursion.

```
flow "Functions"

fun add(a, b) {
    return a + b
}

fun factorial(n) {
    if n <= 1 {
        return 1
    }
    return n * factorial(n - 1)
}

fun isEven(n) {
    return n % 2 == 0
}

say add(4, 6)
say "10! = " + factorial(10)
say "7 is even: " + isEven(7)
```

Prints:

```
10
10! = 3628800
7 is even: false
```

### Number guessing logic

Number guessing logic: a binary-search player (no keyboard input) using while, break, floor and an else-if chain.

```
flow "Number guessing"

// The secret is fixed, so no keyboard input is needed. The program
// plays the guessing game for you with a binary search.
let secret = 37
let low = 1
let high = 100
let guesses = 0

while low <= high {
    let guess = floor((low + high) / 2)
    guesses = guesses + 1
    if guess == secret {
        say "Found " + guess + " in " + guesses + " guesses"
        break
    } else if guess < secret {
        say guess + " is too low"
        low = guess + 1
    } else {
        say guess + " is too high"
        high = guess - 1
    }
}
```

Prints:

```
50 is too high
25 is too low
Found 37 in 3 guesses
```

### Student score analyzer

Student score analyzer: for loops over an array, max, min, round, push and join.

```
flow "Score analyzer"

let scores = [72, 85, 91, 58, 66, 94]
let total = 0
let best = scores[0]
let worst = scores[0]
let passed = 0

for score in scores {
    total = total + score
    best = max(best, score)
    worst = min(worst, score)
    if score >= 60 {
        passed = passed + 1
    }
}

say "Students: " + length(scores)
say "Average: " + round(total / length(scores), 1)
say "Highest: " + best
say "Lowest: " + worst
say "Passed: " + passed + " of " + length(scores)

let grades = []
for score in scores {
    if score >= 90 {
        push(grades, "A")
    } else if score >= 80 {
        push(grades, "B")
    } else if score >= 70 {
        push(grades, "C")
    } else if score >= 60 {
        push(grades, "D")
    } else {
        push(grades, "F")
    }
}
say "Grades: " + join(grades, ", ")
```

Prints:

```
Students: 6
Average: 77.7
Highest: 94
Lowest: 58
Passed: 5 of 6
Grades: C, B, A, F, D, A
```

### Array statistics

Array statistics: functions calling functions, a sort written in NodeFlow, short-circuit and, pow and sqrt.

```
flow "Array statistics"

fun sum(values) {
    let total = 0
    for v in values {
        total = total + v
    }
    return total
}

// Insertion sort on a copy, so the original array is not changed.
// "j >= 0 and ..." never reads result[-1]: and stops at the first false.
fun sorted(values) {
    let result = []
    for v in values {
        push(result, v)
    }
    let i = 1
    while i < length(result) {
        let current = result[i]
        let j = i - 1
        while j >= 0 and result[j] > current {
            result[j + 1] = result[j]
            j = j - 1
        }
        result[j + 1] = current
        i = i + 1
    }
    return result
}

fun median(values) {
    let s = sorted(values)
    let n = length(s)
    let mid = floor(n / 2)
    if n % 2 == 1 {
        return s[mid]
    }
    return (s[mid - 1] + s[mid]) / 2
}

fun variance(values) {
    let mean = sum(values) / length(values)
    let squares = []
    for v in values {
        push(squares, pow(v - mean, 2))
    }
    return sum(squares) / length(values)
}

let data = [4, 8, 15, 16, 23, 42]
say "Count: " + length(data)
say "Sum: " + sum(data)
say "Mean: " + sum(data) / length(data)
say "Median: " + median(data)
say "Sorted: " + str(sorted([5, 2, 9, 1]))
say "Std dev: " + round(sqrt(variance(data)), 3)
```

Prints:

```
Count: 6
Sum: 108
Mean: 18
Median: 15.5
Sorted: [1, 2, 5, 9]
Std dev: 12.315
```

### String processing

String processing: trim, split, join, upper, startsWith, endsWith, contains and replace.

```
flow "String processing"

let sentence = "  The quick brown fox jumps over the lazy dog  "
let clean = trim(sentence)
let words = split(clean, " ")

say "Words: " + length(words)
say "Upper: " + upper(clean)
say "Starts with The: " + startsWith(clean, "The")
say "Ends with dog: " + endsWith(clean, "dog")
say "Has 'fox': " + contains(clean, "fox")

// Strings cannot be indexed, so split a word into letters to change one.
fun capitalize(word) {
    if length(word) == 0 {
        return word
    }
    let letters = split(word, "")
    letters[0] = upper(letters[0])
    return join(letters, "")
}

let titled = []
for word in words {
    push(titled, capitalize(word))
}
say join(titled, " ")
say replace(clean, "the", "a")
say join(split("a,b,c", ","), "-")
```

Prints:

```
Words: 9
Upper: THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG
Starts with The: true
Ends with dog: true
Has 'fox': true
The Quick Brown Fox Jumps Over The Lazy Dog
The quick brown fox jumps over a lazy dog
a-b-c
```

### Object-based student records

Object-based student records: objects inside arrays, adding properties, shared references, keys.

```
flow "Student records"

fun makeStudent(name, scores) {
    return {name: name, scores: scores, passed: false}
}

fun average(values) {
    let total = 0
    for v in values {
        total = total + v
    }
    return total / length(values)
}

let students = [
    makeStudent("Ada", [92, 88, 95]),
    makeStudent("Tunde", [55, 62, 48]),
    makeStudent("Zainab", [78, 81, 69])
]

// The loop variable refers to the same object, so changing it updates the list.
for student in students {
    student.average = round(average(student.scores), 1)
    student.passed = student.average >= 60
}

for student in students {
    let status = "retake"
    if student.passed {
        status = "pass"
    }
    say student.name + ": " + student.average + " (" + status + ")"
}

let best = students[0]
for student in students {
    if student.average > best.average {
        best = student
    }
}
say "Top student: " + best.name
say keys(best)
```

Prints:

```
Ada: 91.7 (pass)
Tunde: 55 (retake)
Zainab: 76 (pass)
Top student: Ada
["name", "scores", "passed", "average"]
```

### Function-based utilities

A function-based utility library: clamp, recursion, building and filtering arrays.

```
flow "Utility functions"

fun clamp(value, low, high) {
    return max(low, min(high, value))
}

fun isEven(n) {
    return n % 2 == 0
}

fun factorial(n) {
    if n <= 1 {
        return 1
    }
    return n * factorial(n - 1)
}

fun fibonacci(count) {
    let result = []
    let a = 0
    let b = 1
    while length(result) < count {
        push(result, a)
        let next = a + b
        a = b
        b = next
    }
    return result
}

fun range(start, stop) {
    let result = []
    let i = start
    while i < stop {
        push(result, i)
        i = i + 1
    }
    return result
}

fun filterEven(values) {
    let result = []
    for v in values {
        if isEven(v) {
            push(result, v)
        }
    }
    return result
}

say clamp(15, 0, 10)
say clamp(-3, 0, 10)
say factorial(6)
say fibonacci(10)
say filterEven(range(1, 11))
say join(fibonacci(5), "+")
```

Prints:

```
10
0
720
[0, 1, 1, 2, 3, 5, 8, 13, 21, 34]
[2, 4, 6, 8, 10]
0+1+1+2+3
```

### Defensive programming (avoiding errors)

Avoiding runtime errors by checking first (has, length, type, toNumber, null results). NodeFlow has no try/catch.

```
flow "Defensive programming"

// NodeFlow has no try/catch: a runtime error ends the program.
// So check values first and the error never happens.

fun safeDivide(a, b) {
    if b == 0 {
        return null
    }
    return a / b
}

fun isDigits(text) {
    if length(text) == 0 {
        return false
    }
    for ch in split(text, "") {
        if not contains("0123456789", ch) {
            return false
        }
    }
    return true
}

let inputs = ["42", "abc", "", "7"]
let total = 0
for text in inputs {
    if isDigits(text) {
        total = total + toNumber(text)
    } else {
        say "Skipping invalid input: '" + text + "'"
    }
}
say "Total: " + total

let user = {name: "Ada"}
if has(user, "email") {
    say user.email
} else {
    say "No email on file"
}

let items = []
if length(items) > 0 {
    say pop(items)
} else {
    say "Nothing to pop"
}

say safeDivide(10, 0)
say safeDivide(10, 4)
say type(safeDivide(1, 0)) + " and " + type(safeDivide(1, 2))
```

Prints:

```
Skipping invalid input: 'abc'
Skipping invalid input: ''
Total: 49
No email on file
Nothing to pop
null
2.5
null and number
```

### Arrays

Array literals, indexing, assignment, push, pop and nested arrays.

```
flow "Arrays"

let scores = [72, 85, 91]
say scores
say "First: " + scores[0]
say "Last: " + scores[length(scores) - 1]

scores[0] = 100
push(scores, 64)
say scores
say "Popped: " + pop(scores)
say "Length: " + length(scores)

let grid = [[1, 2], [3, 4]]
say grid[1][0]
```

Prints:

```
[72, 85, 91]
First: 72
Last: 91
[100, 85, 91, 64]
Popped: 64
Length: 3
3
```

### Standard library

A short tour of the string and number functions.

```
flow "Standard library"

say upper("node") + lower("FLOW")
say "[" + trim("  padded  ") + "]"
say contains("NodeFlow", "Flow")
say length("hello")

say abs(-7.5)
say floor(2.9)
say ceil(2.1)
say round(3.14159, 2)
say min(4, 9)
say max(4, 9)
```

Prints:

```
NODEflow
[padded]
true
5
7.5
2
3
3.14
4
9
```

### Average of scores

A function that averages an array, with str() and round().

```
flow "Average of scores"

fun average(values) {
    if length(values) == 0 {
        return 0
    }
    let total = 0
    let i = 0
    while i < length(values) {
        total = total + values[i]
        i = i + 1
    }
    return total / length(values)
}

let scores = [72, 85, 91]
say "Scores: " + str(scores)
say "Average: " + average(scores)
say "Rounded: " + round(average(scores), 1)
```

Prints:

```
Scores: [72, 85, 91]
Average: 82.6666666667
Rounded: 82.7
```

### Objects, loops, break and continue

Objects, nested data, for loops, break and continue together.

```
flow "Gradebook"

let classroom = {
    name: "Year 1",
    students: [
        {name: "Emmanuel", score: 85, active: true},
        {name: "Tunde", score: 40, active: false},
        {name: "Ada", score: 92, active: true},
        {name: "Zainab", score: 67, active: true}
    ]
}

let total = 0
let counted = 0

for student in classroom.students {
    if not student.active {
        say "Skipping " + student.name
        continue
    }
    total = total + student.score
    counted = counted + 1
    if student.score >= 90 {
        say "Top student found: " + student.name
        break
    }
}
say "Counted " + counted + " active students"
say "Average so far: " + round(total / counted, 1)

classroom.students[2].score = 55
let summary = {title: classroom.name, passed: [], fields: keys(classroom)}
for student in classroom.students {
    if student.score >= 50 {
        push(summary.passed, student.name)
    }
}
say summary
```

Prints:

```
Skipping Tunde
Top student found: Ada
Counted 2 active students
Average so far: 88.5
{title: "Year 1", passed: ["Emmanuel", "Ada", "Zainab"], fields: ["name", "students"]}
```

### Debugger practice (try breakpoints on lines 6 and 12)

Practice for the debugger: set breakpoints on lines 6 and 12, step into average(), and inspect student and total.

```
flow "Debugger practice"

fun average(values) {
    let total = 0
    for v in values {
        total = total + v
    }
    return total / length(values)
}

fun describe(student) {
    let avg = average(student.scores)
    if avg >= 80 {
        return student.name + ": pass"
    }
    return student.name + ": retake"
}

let students = [
    {name: "Ada", scores: [90, 85, 95]},
    {name: "Tunde", scores: [60, 70, 65]}
]

let report = []
for s in students {
    push(report, describe(s))
}

for line in report {
    say line
}
```

Prints:

```
Ada: pass
Tunde: retake
```

### Execution limit demo

An endless loop. The step limit stops it with a ResourceLimitError: this example is meant to fail.

```
flow "Runaway loop"

// This loop never ends. The step limit stops it.
while true {
    say "loop"
}
```

This example is meant to fail with a `ResourceLimitError`.

### Multi-file sample project: Modules Demo

Open it from **Examples**. It shows `import` and `export` across a folder.

`main.nf` (main):

```
flow "Modules demo"

import { square, average, PI_ISH } from "math.nf"
import { greet, lucky } from "lib/greet.nf"

say greet("NodeFlow")
say "Lucky number: " + lucky()
say "5 squared is " + square(5)
say "Average: " + average([72, 85, 91])
say "Circle area (r=2): " + round(PI_ISH * square(2), 2)
```

`math.nf`:

```
// math.nf: shared helpers. Only names marked export can be imported.
export let PI_ISH = 3.14159

export fun square(n) {
    return n * n
}

export fun average(values) {
    let total = 0
    for v in values {
        total = total + v
    }
    return total / length(values)
}
```

`lib/greet.nf`:

```
// lib/greet.nf: import paths are relative to the importing file ("../" goes up one folder)
import { square } from "../math.nf"

export fun greet(name) {
    return "Hello, " + name + "!"
}

export fun lucky() {
    return square(7)
}
```

## 8. Limits

Every run is bounded. All limits live in one place, the `LIMITS` object at the top of `script.js`.

| Limit | Value |
|---|---|
| Evaluation steps per run (changeable in Settings) | 200,000 |
| Running time per run | 5 seconds |
| Nested function calls | 100 |
| Nested expression evaluations | 1,000 |
| Nesting of brackets, blocks and unary operators in source | 100 |
| Characters per source file | 200,000 |
| Elements in an array | 10,000 |
| Properties in an object | 10,000 |
| Characters in a string | 1,000,000 |
| Lines of output kept | 2,000 |
| Modules loaded in one run | 50 |
| Files in a project | 50 |
| Characters across a project | 1,000,000 |

Reaching a limit stops the program with a `ResourceLimitError` that names the limit. A number is always finite: a literal or result too large for a number is an error, never `Infinity` or `NaN`.

## 9. Testing

### Running the tests on an Android phone

1. Open NodeFlow and tap **Run Tests** in the toolbar.
2. Wait for the progress line to finish (a few seconds to a few tens of seconds depending on the phone).
3. Read the summary line: it must say `0 failed`. Every group is listed; failed tests open automatically and show *Expected* and *Actual*. Tap **Run again** to repeat.

The tests run the real lexer, parser, interpreter, module loader, project storage layer, debugger controller and Run controller. They do not touch your editor, your project or your saved files. The randomised tests use fixed seeds, so every run on every device is identical.

### What the suite covers

Results of the run made while preparing this release (Node 22, same `script.js`):

| Group | Covers | Tests | Passed |
|---|---|---|---|
| A. Core language | Hello world to recursion: output, variables, conditions, loops, functions, scope | 17 | 17 |
| B. Error detection | Lexical, parse and runtime errors with exact line and column | 24 | 24 |
| C. Recursion and limits | Step, recursion, nesting, size limits, the Stop test | 10 | 10 |
| D. Repeated runs | Isolation between runs, recovery after errors | 4 | 4 |
| E. Arrays and basic library | Arrays, indexing, mutation, first built-ins, invalid arguments | 67 | 67 |
| F. Objects and loops | Objects, nested data, for, break, continue, limits | 66 | 66 |
| G. Modules | Imports, exports, paths, caching, cycles, errors across files, shared limits | 54 | 54 |
| H. Projects and storage | Validation, file operations, export/import, three storage backends, damaged data | 11 | 11 |
| I. Debugger | Breakpoints, stepping, inspection, call stack, trace, stop, equivalence with Run | 39 | 39 |
| J. Lexer and parser | Tokens, positions, tree shapes, precedence, syntax errors | 24 | 24 |
| K. Standard library | Every function, edge cases, invalid arguments, length limits | 100 | 100 |
| L. Documentation | Every Help example and example program is executed; coverage of built-ins and limits | 9 | 9 |
| M. Error messages | Exact message text and the displayed form | 53 | 53 |
| N. Oracles | 1,200 random arithmetic and 600 random logic expressions against independent calculation | 2 | 2 |
| O. Robustness | Random and damaged programs never crash; Run, stoppable Run and debugger agree | 3 | 3 |
| P. Security and limits | No JavaScript globals or prototypes reachable, path escapes, hostile programs, no eval | 7 | 7 |
| Q. Editor helpers | Colour layer escaping, Enter and Shift+Tab behaviour, gutter taps | 6 | 6 |
| R. Run and Stop | Sliced Run equals normal Run; Stop; time limit; interleaving | 9 | 9 |
| **Total** | | **505** | **505** |

Failed: 0. Deferred: 0.

Not covered by automated tests (see the manual checklist): real touch input, layout on a real screen, the on-screen keyboard, real IndexedDB, other browsers.

### Manual checklist for a real phone

- [ ] Open `index.html`; the starter program runs and prints `Hello, NodeFlow!`.
- [ ] Type in the editor: text, Enter after `{` indents, the symbol keys insert, nothing is mis-aligned with the colours.
- [ ] **Run** a long loop (`while true { }` in a file): **Stop** appears and ends it at once.
- [ ] Tap a line number: a red dot appears; **Debug** pauses there; Step over/into/out and the Variables, Stack and Trace tabs work.
- [ ] **Files**: create `lib/a.nf`, import it from `main.nf`, run; rename and delete with confirmation.
- [ ] **Save**, reload the page, **Open** the project; edit without saving, reload: the edits are still there.
- [ ] **Project, Export project file**, then **Import** it back.
- [ ] **Help**: search `split`, run its example, add it to the project.
- [ ] **Run Tests**: `0 failed`.
- [ ] Rotate the phone and open the keyboard: the editor stays usable.

## 10. Release checklist

**PASS (executed):** verified by tests that were actually run for this release. **PASS (reported):** reported by the project owner after trying NodeFlow on an Android phone; this release build could not observe it. **NOT VERIFIED:** no evidence either way. **FAIL:** known broken.

| Area | Result | Evidence |
|---|---|---|
| Core language (variables, operators, precedence, conditions, loops, break/continue, functions, closures, recursion) | PASS (executed) | groups A, B, C, J, N and O; 1,200 random expressions agree with an independent calculation |
| Arrays, objects, indexing, mutation, references | PASS (executed) | groups E, F |
| Standard library (28 functions), invalid arguments, edge cases | PASS (executed) | groups E, K; every Help example executed (L) |
| Error messages, categories, file / line / column, call traces | PASS (executed) | groups B, J, M |
| Execution limits, recursion limit, stopping runaway programs | PASS (executed) | groups C, P, R; hostile programs end in under 4 s |
| Run can be stopped; the page stays responsive | PASS (executed) | group R and the Run/Stop interface test (simulated page) |
| Modules, import/export, path safety, cycles | PASS (executed) | groups G, P |
| Projects: file operations, save, reopen, export, import, damaged data | PASS (executed) | group H (storage logic through localStorage and in-memory backends) |
| Debugger: breakpoints, stepping, inspection, stack, trace, stop | PASS (executed) | group I; thousands of random debugger pauses match a normal run exactly |
| No `eval`, no JavaScript globals or prototypes reachable, output is text | PASS (executed) | group P, group Q, and a scan: the only `innerHTML` assignment is the escaped colour layer |
| Documentation accuracy (Help, examples, limits, built-in coverage) | PASS (executed) | group L |
| Data loss protection: autosave on typing and when the page is hidden; warning about two tabs | PASS (executed, simulated events) | interface test with simulated page events |
| Layout and usability on a narrow Android screen | PASS (reported) | project owner, Android phone |
| Real IndexedDB save and reopen | PASS (reported) | project owner, Android phone |
| JavaScript stack headroom for deep recursion on a phone | PASS (reported) | project owner; failure would be a controlled limit error |
| Browsers other than Chrome for Android (Firefox, Safari, desktop browsers) | NOT VERIFIED | not tested |
| Screen readers and other assistive technology | NOT VERIFIED | some ARIA labels exist; never tested with assistive technology |
| Very low-memory devices; very large projects | NOT VERIFIED | limits exist (see section 8); syntax colours switch off above 50,000 characters |
| Real-browser behaviour of page-hide autosave and cross-tab warning | NOT VERIFIED | tested with simulated events only |
| Known critical bugs | none known | the bugs found while preparing 1.0 are listed in the changelog and have regression tests |

**Recommendation:** release 1.0. The core language, library, limits, modules, projects and debugger have executed evidence and no known critical bug remains. The NOT VERIFIED rows are about environments, not about known failures; say so in the release notes.

## 11. Security notes

NodeFlow runs programs you write, in your own browser. These protections exist and are tested:

- Programs are **interpreted** (lexer, parser, tree-walking interpreter). `eval` and `new Function` are never used.
- A program can only see what the language gives it: no JavaScript globals (`window`, `document`, `localStorage`, `fetch`, ...), no prototype access (`__proto__`, `constructor` are ordinary names; objects are stored in a `Map`), no file or network access.
- Program output and file names are shown as **text**; the only markup NodeFlow builds from your text is the syntax-colour layer, which escapes every character.
- **Resource limits** (section 8) bound time, memory growth, recursion and output; a program can be stopped at any time.
- Module paths are normalised and cannot leave the project; imported project files are validated for structure, paths and sizes before they are accepted.

Honest limits of these claims:

- **No formal security audit** has been carried out. These are tests of the protections that exist, not proof that none can be bypassed.
- Programs run on the browser's main thread in the page's own origin. A bug in the interpreter itself could in principle have effects a program should not have; none is known.
- Everything stored in the browser (projects, working copy) is readable by any script on the same origin. If you host NodeFlow on an address shared with other pages (for example a `username.github.io` site), those pages can read it. NodeFlow keys all start with `nf.` and the IndexedDB database is `nodeflow`.
- Do not treat NodeFlow as a way to safely run code you do not trust beyond what is described here.

## 12. Known limitations and future work

**Language:** no `try`/`catch` (check values first with `has`, `length`, `type`); no sort function (the *Array statistics* example shows one written in NodeFlow); strings cannot be indexed (use `split`); no negative array indexes; no import renaming (`as`) or wildcard imports; numbers are 64-bit floating point and print with 12 significant digits (so `0.1 + 0.2 == 0.3` is `false`); no file, network or clock access.

**Editor and projects:** undo history is lost when you switch files; imports are not rewritten when a file is renamed; code is read-only while a program runs or is debugged; use one browser tab at a time; project export is a single JSON file (no ZIP); syntax colours switch off for files above 50,000 characters.

**Debugger:** stepping is per statement, not per expression; a `for` or `while` line stops once when reached and then each body statement stops on every pass; debugging always starts at the main file.

**Platform:** verified only on Chrome for Android (see section 10).

**Recommended future work (not promised):** `try`/`catch`; a sort and more collection functions; string indexing and slicing; import aliases; per-file undo history; ZIP export; accessibility testing with a screen reader; verification on more browsers.

## 13. Changelog

### 1.0.0 (first stable release)

**Bugs found and fixed**

- A number literal too large for a number, or an arithmetic result that overflowed, silently became `Infinity`; `Infinity - Infinity` was then *printed as `-Infinity`*. Numbers are now always finite: these cases are a `LexicalError` ("Number literal is too large") or a `RuntimeError` ("Number overflow: the result of '*' is too large"). `NaN` can no longer exist, and the display function can no longer mislabel it.
- Run could not be stopped and could freeze the page for several seconds on long programs. Run now works in short slices of the same interpreter: the page stays responsive, a **Stop** button appears while a program runs, and it ends the program at once. The time limit counts running time only. (Short programs still finish inside the tap.)
- The working copy was saved only on typing pauses and on `pagehide`, which phones often skip when an app is backgrounded; it is now also saved whenever the page is hidden.
- Two open tabs silently overwrote each other's autosave; a change from another tab now shows a warning.
- Typing in very large files (up to 200,000 characters) was slowed by syntax colouring on every keystroke; colouring now switches off above 50,000 characters.

**Behaviour changes to be aware of:** overflowing arithmetic is an error instead of `Infinity`.

**Quality work**

- Error normalisation (JavaScript stack overflow, internal errors) now lives in one function shared by Run, the stoppable Run and the debugger.
- The editor's pure logic (colour layer, Enter, Shift+Tab, gutter taps) moved into testable functions.
- New test groups: oracles against independent calculation (N), seeded robustness fuzzing (O), security regression (P), editor helpers (Q), Run and Stop (R); the Stop test is no longer deferred. The suite grew from 475 to 505 tests, with a progress display while it runs.
- Stress probes run during the release (random token soup, damaged examples, random valid programs under random debugger stepping, random project operations, hostile text round-trips) found no crash or interpreter corruption.

### 0.9 (release candidate): the 28-function standard library, searchable Help with runnable examples, the example library, documentation tests, `toNumber` made stricter (hexadecimal text such as `"0x10"` is now an error), string length limit.
### 0.8: the debugger (interpreter rewritten as generators so it can pause between steps).
### 0.7: modules (`import` / `export`), multi-file projects, the explorer, IndexedDB storage with fallbacks, project export and import.
### 0.6: objects, `for` loops, `break` and `continue`, `keys` and `has`.
### 0.5: arrays, indexing, the first standard library.
### 0.4: structured errors with locations, resource limits, the in-app test runner.
### 0.1: lexer, parser, interpreter, the editor, examples.

## 14. Implementation inventory

Status of every feature at 1.0, by the strictest evidence available.

**Implemented and verified (executed tests):** lexer, parser, AST, tree-walking interpreter; variables and scope; operators and precedence; comparison and equality; conditions; `while`, `for`, `break`, `continue`; functions, closures, recursion; arrays and objects; 28 built-in functions; structured errors with file, line, column and call trace; step, time, recursion, nesting, size and string limits; modules and path safety; project model, validation, export, import and three storage backends (logic); the debugger (breakpoints, stepping, inspector, stack, trace, stop); the stoppable Run; the Help table and examples; the editor's pure helpers; the security properties listed in section 11.

**Implemented, reported working by the project owner on an Android phone, not verifiable here:** the real touch interface and layout, real IndexedDB, real on-screen keyboard behaviour, deep-recursion headroom.

**Implemented but not verified:** other browsers; assistive technology; page-hide autosave and cross-tab warning in real browsers (simulated only).

**Partially implemented:** accessibility (labels and roles exist, never tested with assistive technology); undo (per text area only; lost when files switch); project backup (JSON only).

**Missing by design (not planned for 1.0):** `try`/`catch`, sorting, string indexing, negative indexes, import aliases, file and network access.

**Broken:** nothing known.


---

## 15. Installing NodeFlow as an app (version 1.0.1)

NodeFlow is now an installable web app (PWA). It is the same three files plus `manifest.webmanifest`, `service-worker.js` and an `icons/` folder.

**Install:** Android: browser menu, *Install app* (or *Add to Home screen*). Windows, Mac, Linux: the install icon in the address bar of Chrome or Edge. iPhone/iPad: Safari, Share, *Add to Home Screen*. When the browser offers it, an **Install** button also appears at the top of NodeFlow (dismissing it hides it for 14 days). Help, *Installing NodeFlow*, shows the steps for the browser you are using.

**Hosting:** the page must be served over **HTTPS** (or from `localhost`); `file://` does not support service workers, so NodeFlow simply runs without the offline cache there. All paths are relative, so it works at a domain root or in a folder such as `https://example.org/nodeflow/` with no editing. Upload every file together, keeping the folder structure.

**Releasing an update:** change `CACHE_VERSION` in `service-worker.js` (for example `1.0.1` to `1.0.2`) and keep it equal to `NF_VERSION` in `script.js`, then upload all files. Browsers re-check the worker on each visit and hourly; they download the whole new version into a new cache and only switch if every file arrived. An **Update** button then appears; it saves the working copy and reloads. If you forget to change `CACHE_VERSION`, users will not see the new files.

**Development:** on `localhost` the offline cache is off so edits show at once; add `?pwa=1` to test it. Adding `?pwa=0` to any address removes the offline cache.

**Your data:** projects, settings and the autosaved working copy live in localStorage and IndexedDB. The service worker cannot reach localStorage, never touches IndexedDB, and caches only the application files, so installing, updating and clearing the offline cache never affect them. Storage keys are unchanged from 1.0.

**Rollback:** redeploy the three original files from `NodeFlow-1.0.0-backup/` and delete the manifest and icons. Because a service worker stays in browsers until replaced, also upload `service-worker.KILL-SWITCH.js` under the name `service-worker.js`: it deletes NodeFlow's caches, unregisters itself and reloads open pages once. Saved projects are not touched.

**Placeholder icon:** `icons/*.png` are a simple generated placeholder (four linked nodes forming an N), **not** official SynthaxLab or NodeFlow branding. Replace the four files, keeping names and sizes (192, 512, maskable 512, apple-touch 180).

**Installed app versus a downloaded program:** an installed PWA is this same web page kept on your device by the browser; it has no `.exe`. A standalone Windows program would be a separate package. No such package has been built.

**Future Windows package (roadmap, not built):** wrap the same four files (no interpreter changes) in a WebView2-based shell (Tauri) or Electron; serve them from a fixed internal address so browser storage stays stable; add Export/Import project to the first-run flow for moving existing work; sign the installer to avoid SmartScreen warnings; offer an installer and a portable zip; test on Windows 10 and 11; keep the web version as the source of truth.

**Changelog 1.0.1:** installable app, offline start, install and update buttons, install help, 5 tests (510 total). No language or editor behaviour changed.

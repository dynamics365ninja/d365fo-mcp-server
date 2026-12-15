/**
 * Probe batch — language-reference claims re-checked against the compiler, 2026-12.
 *
 * The knowledge entries operators-precedence, switch-loops, reserved-words,
 * attributes-authoring, event-handlers and select-statement make claims that
 * either the refreshed Microsoft language reference (2026-12-09) now states
 * differently, or that contradicted another entry. Each claim the edit relies on
 * is a probe here, with `expect` set to what xppc actually answered.
 *
 * Provenance: run on 2026-12-12 with xppc 7.0.8358.21 on platform 10.0.2919.42,
 * in a throwaway model through an equivalent runner on a UDE (same class shape
 * as this harness writes, with a negative control that failed as expected). This
 * file has not been run through xppcProbe.ts itself, which needs the K:/AosService
 * sandbox. Rerun it there with:
 *
 *   npm run oracle:probe -- --file scripts/oracles/probes/xpp-reference-2026-12.ts \
 *     --json .oracle-probe-xpp-reference-2026-12.json
 *
 * Runtime facts used by the same edit (evaluation order of && / ||, catch inside
 * tts, retry and the Infolog, while select with a local in the where, sum over no
 * rows, anytype re-typing, conPeek(c, 0)) cannot be decided by a compile probe;
 * they were run as a class on the same UDE and are cited in the rules text.
 */
import type { Probe } from '../xppcProbe.js';

const probes: Probe[] = [
  // ── Event handlers ────────────────────────────────────────────────────────
  {
    id: 'InstanceEventHandler',
    question: 'Can an INSTANCE method be subscribed with += eventhandler(this.h)?',
    methods: [
      `    delegate void moved(int _x)
    {
    }`,
      `    public void h(int _x)
    {
    }`,
      `    public void run()
    {
        this.moved += eventhandler(this.h);
        this.moved(1);
    }`,
    ],
    expect: 'compiles',
  },

  // ── Attributes: method vs class ───────────────────────────────────────────
  {
    id: 'AttrTwoLinesMethod',
    question: 'Two attribute bracket lines on one METHOD — parse error that stops the build?',
    methods: [
      `    [SysObsolete('a', false, 01\\01\\2026)]
    [Hookable(false)]
    public void run()
    {
    }`,
    ],
    parseLevel: true,
    expect: 'fails',
  },
  {
    id: 'AttrOneBracketMethod',
    question: 'Two attributes in ONE bracket on a method compile?',
    methods: [
      `    [SysObsolete('a', false, 01\\01\\2026), Hookable(false)]
    public void run()
    {
    }`,
    ],
    expect: 'compiles',
  },
  {
    id: 'AttrTwoLinesClass',
    question: 'Two attribute bracket lines on a CLASS declaration compile?',
    declaration: `[SysObsolete('a', false, 01\\01\\2026)]
[Hookable(false)]
public class ConProbeAttrTwoLinesClass`,
    body: '',
    expect: 'compiles',
  },

  // ── Operators ─────────────────────────────────────────────────────────────
  { id: 'MulAssign', question: 'Does *= compile?', body: 'int x = 2;\nx *= 3;', expect: 'compiles' },
  { id: 'DivAssign', question: 'Does /= compile?', body: 'real x = 6;\nx /= 3;', expect: 'compiles' },
  {
    id: 'ModOperator',
    question: 'Is % an operator? (expected "Invalid token \'%\'")',
    body: 'int x = 7 % 2;',
    parseLevel: true,
    expect: 'fails',
  },
  {
    id: 'ModAssign',
    question: 'Does %= compile? (expected "Invalid token \'%\'")',
    body: 'int x = 7;\nx %= 2;',
    parseLevel: true,
    expect: 'fails',
  },
  {
    id: 'PostIncAssign',
    question: 'Is y++ usable as an expression on the right of =?',
    body: 'int x;\nint y;\nx = y++;',
    parseLevel: true,
    expect: 'fails',
  },
  {
    id: 'PostIncArgument',
    question: 'Is y++ usable as a call argument?',
    body: 'int y;\ninfo(int2Str(y++));',
    parseLevel: true,
    expect: 'fails',
  },

  // ── Reserved and removed words ────────────────────────────────────────────
  {
    id: 'AsyncName',
    question: 'Is async rejected as a variable name ("X++ keyword")?',
    body: 'int async;\nasync = 1;',
    parseLevel: true,
    expect: 'fails',
  },
  {
    id: 'AwaitName',
    question: 'Is await rejected as a variable name ("X++ keyword")?',
    body: 'int await;\nawait = 1;',
    parseLevel: true,
    expect: 'fails',
  },
  { id: 'WindowStmt', question: 'Does window 10, 10; compile?', body: 'window 10, 10;', parseLevel: true, expect: 'fails' },
  { id: 'PauseStmt', question: 'Does pause; compile?', body: 'pause;', parseLevel: true, expect: 'fails' },
  { id: 'PrintStmt', question: 'Does print compile (silently)?', body: "print 'x';", expect: 'compiles' },

  // ── The in operator ───────────────────────────────────────────────────────
  {
    id: 'InEnumContainerVar',
    question: 'in with an ENUM field and a container VARIABLE compiles?',
    locals: `        CustTable custTable;
        container blocked = [CustVendorBlocked::All, CustVendorBlocked::Invoice];`,
    body: 'select firstOnly custTable where custTable.Blocked in blocked;',
    expect: 'compiles',
  },
  {
    id: 'InContainerLiteral',
    question: 'in with a container LITERAL ("Container literals in \'in\' expression are not supported")?',
    locals: '        CustTable custTable;',
    body: 'select firstOnly custTable where custTable.Blocked in [CustVendorBlocked::All];',
    expect: 'fails',
  },
  {
    id: 'InStrField',
    question: 'in with a str field ("Types ... and \'container\' are not compatible with operator \'in\'")?',
    locals: `        CustTable custTable;
        container groups = ['10', '20'];`,
    body: 'select firstOnly custTable where custTable.CustGroup in groups;',
    expect: 'fails',
  },
  {
    id: 'InInt64Field',
    question: 'in with an int64 field (RecId) — same incompatibility?',
    locals: `        CustTable custTable;
        container ids = [1, 2];`,
    body: 'select firstOnly custTable where custTable.RecId in ids;',
    expect: 'fails',
  },

  // ── select clause order ───────────────────────────────────────────────────
  {
    id: 'WhereBeforeJoin',
    question: 'May the main table\'s where come BEFORE the join?',
    locals: `        CustTable custTable;
        CustTrans custTrans;`,
    body: `while select custTable
    where custTable.Blocked == CustVendorBlocked::No
    join custTrans
    where custTrans.AccountNum == custTable.AccountNum
{
}`,
    expect: 'compiles',
  },
  {
    id: 'OrderByEachJoin',
    question: 'order by on the main table AND on the joined table, each before its where?',
    locals: `        CustTable custTable;
        CustTrans custTrans;`,
    body: `while select custTable
    order by AccountNum
    where custTable.Blocked == CustVendorBlocked::No
    join custTrans
    order by TransDate
    where custTrans.AccountNum == custTable.AccountNum
{
}`,
    expect: 'compiles',
  },
  {
    id: 'OrderByAfterWhere',
    question: 'order by AFTER where is a compile error?',
    locals: '        CustTable custTable;',
    body: `while select custTable
    where custTable.Blocked == CustVendorBlocked::No
    order by AccountNum
{
}`,
    parseLevel: true,
    expect: 'fails',
  },
  {
    id: 'FunctionInWhere',
    question: 'A function call in a where clause compiles (no language rule against it)?',
    locals: '        CustTable custTable;',
    body: `select firstOnly custTable
    where custTable.CreatedDateTime < DateTimeUtil::utcNow();`,
    expect: 'compiles',
  },
];

export default probes;

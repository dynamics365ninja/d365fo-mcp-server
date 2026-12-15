/**
 * COL002 — a List, Set or Map changed inside the while (en.moveNext()) loop that
 * enumerates it. A warning: it compiles, and the enumerator is invalid once the
 * collection gains or loses elements.
 */
import { describe, expect, it } from 'vitest';
import { runRules } from '../../src/tools/analysis/validateXpp.js';

const col002 = (code: string) => runRules(code, 'xpp').filter(v => v.rule === 'COL002');

describe('COL002 — collection changed while enumerating', () => {
  it('flags set.remove inside the loop over the set', () => {
    const v = col002(`
    void run()
    {
        Set ids = new Set(Types::Integer);
        SetEnumerator en = ids.getEnumerator();
        while (en.moveNext())
        {
            if (en.current() > 3)
            {
                ids.remove(en.current());
            }
        }
    }`);
    expect(v).toHaveLength(1);
    expect(v[0].severity).toBe('warning');
    expect(v[0].line).toBe(10);
    expect(v[0].fix).toMatch(/xpp-data-collection/);
  });

  it('flags list.addEnd, set.add and map.remove, with the enumerator assigned later', () => {
    expect(col002(`
    void run(List _list, Map _map)
    {
        ListEnumerator le;
        MapEnumerator me = _map.getEnumerator();
        le = _list.getEnumerator();
        while (le.moveNext()) { _list.addEnd(le.current()); }
        while (me.moveNext()) { _map.remove(me.currentKey()); }
    }`)).toHaveLength(2);
  });

  it('accepts changes to another collection, map.insert, and a change followed by break', () => {
    expect(col002(`
    void run(Set _source, Map _counts)
    {
        Set result = new Set(Types::Integer);
        SetEnumerator en = _source.getEnumerator();
        MapEnumerator me = _counts.getEnumerator();
        while (en.moveNext())
        {
            result.add(en.current());
            if (en.current() == 0)
            {
                _source.remove(0);
                break;
            }
        }
        while (me.moveNext())
        {
            _counts.insert(me.currentKey(), me.currentValue() + 1);
        }
        _source.add(1);
    }`)).toHaveLength(0);
  });

  it('does not connect an enumerator to a collection of the same name in another method', () => {
    expect(col002(`
    void a(Set _s)
    {
        SetEnumerator en = _s.getEnumerator();
    }
    void b(Set _s, SetEnumerator en)
    {
        while (en.moveNext()) { _s.add(1); }
    }`)).toHaveLength(0);
  });

  it('accepts a loop that takes a fresh enumerator after changing the collection', () => {
    expect(col002(`
    void run(Set _s)
    {
        SetEnumerator en = _s.getEnumerator();
        while (en.moveNext())
        {
            _s.remove(en.current());
            en = _s.getEnumerator();
        }
    }`)).toHaveLength(0);
  });
});

describe('COL002 — what the shipped-code sweep taught', () => {
  const ids = (code: string) => runRules(code, 'xpp').map(v => v.rule);

  it('ignores a loop whose enumerator comes from another collection than the one changed', () => {
    expect(ids(`
    void run(Set _source)
    {
        Set allNums = new Set(Types::String);
        SetEnumerator numsEnum = allNums.getEnumerator();
        numsEnum = _source.getEnumerator();
        while (numsEnum.moveNext())
        {
            allNums.add(numsEnum.current());
        }
    }`)).not.toContain('COL002');
  });

  it('ignores a change made in a block that then breaks out of the loop', () => {
    expect(ids(`
    void run(Set tableSet, List orderedList)
    {
        SetEnumerator setEnum = tableSet.getEnumerator();
        while (setEnum.moveNext())
        {
            if (setEnum.current() == 1)
            {
                orderedList.addEnd(setEnum.current());
                tableSet.remove(setEnum.current());
                found = true;
                break;
            }
        }
    }`)).not.toContain('COL002');
  });
});

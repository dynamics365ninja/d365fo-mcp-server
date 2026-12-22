import { describe, expect, it } from 'vitest';
import {
  buildDeepLink, deepLinkAnswer, normalizeEnvironmentRoot, parseDeepLinkTarget,
} from '../../src/tools/readers/deepLink';

const ROOT = 'https://contoso-dev.cloud.onebox.dynamics.com/';
const env = async () => ({ url: ROOT, source: 'CloudInstanceURL of XPP config ContosoDev___10.0.0.0' });

/** An index that knows the given `name -> type` pairs. */
const index = (pairs: Record<string, string[]>) =>
  (name: string, type: string) => (pairs[name] ?? []).includes(type);

describe('parseDeepLinkTarget', () => {
  it('reads a bare name, a kind prefix and a company suffix', () => {
    expect(parseDeepLinkTarget('CustTableListPage')).toEqual({ kind: undefined, name: 'CustTableListPage', company: undefined });
    expect(parseDeepLinkTarget('action:ContosoRentPost@usmf')).toEqual({ kind: 'action', name: 'ContosoRentPost', company: 'USMF' });
    expect(parseDeepLinkTarget(' class:ContosoRentJob ')).toEqual({ kind: 'class', name: 'ContosoRentJob', company: undefined });
  });

  it('refuses what is not an AOT name, a kind or a company', () => {
    expect(parseDeepLinkTarget('')).toHaveProperty('error');
    expect(parseDeepLinkTarget('form:CustTable')).toHaveProperty('error');
    expect(parseDeepLinkTarget('Cust Table')).toHaveProperty('error');
    expect(parseDeepLinkTarget('CustTable&cls=x')).toHaveProperty('error');
    expect(parseDeepLinkTarget('CustTable@us mf')).toHaveProperty('error');
  });
});

describe('normalizeEnvironmentRoot', () => {
  it('keeps the origin of an http(s) URL only', () => {
    expect(normalizeEnvironmentRoot('https://contoso-dev.cloud.onebox.dynamics.com')).toBe(ROOT);
    expect(normalizeEnvironmentRoot('https://contoso-dev.cloud.onebox.dynamics.com/namespaces/AXSF/')).toBe(ROOT);
    expect(normalizeEnvironmentRoot('ftp://contoso')).toBeNull();
    expect(normalizeEnvironmentRoot('https://user:pw@contoso.com/')).toBeNull();
    expect(normalizeEnvironmentRoot('')).toBeNull();
    expect(normalizeEnvironmentRoot(undefined)).toBeNull();
  });
});

describe('buildDeepLink', () => {
  it('writes the documented mi forms', () => {
    expect(buildDeepLink(ROOT, { kind: 'display', name: 'CustTableListPage', company: 'USMF' }))
      .toBe(`${ROOT}?cmp=USMF&mi=CustTableListPage`);
    expect(buildDeepLink(ROOT, { kind: 'action', name: 'ContosoRentPost' })).toBe(`${ROOT}?mi=action:ContosoRentPost`);
    expect(buildDeepLink(ROOT, { kind: 'output', name: 'ContosoRentReport' })).toBe(`${ROOT}?mi=output:ContosoRentReport`);
    expect(buildDeepLink(ROOT, { kind: 'class', name: 'SysFlushAOD', company: 'USMF' }))
      .toBe(`${ROOT}?cmp=USMF&mi=SysClassRunner&cls=SysFlushAOD`);
  });
});

describe('deepLinkAnswer', () => {
  it('finds the menu item kind in the index', async () => {
    const r = await deepLinkAnswer('ContosoRentPost', {
      environmentRoot: env, hasSymbol: index({ ContosoRentPost: ['menu-item-action'] }),
    });
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain(`Deep link: ${ROOT}?mi=action:ContosoRentPost`);
    expect(r.text).toContain('action menu item in the index');
    expect(r.text).toContain('environment was not called');
  });

  it('falls back to a class when no menu item has the name', async () => {
    const r = await deepLinkAnswer('ContosoRentJob', { environmentRoot: env, hasSymbol: index({ ContosoRentJob: ['class'] }) });
    expect(r.text).toContain(`${ROOT}?mi=SysClassRunner&cls=ContosoRentJob`);
  });

  it('asks for the kind when two menu items share the name', async () => {
    const r = await deepLinkAnswer('ContosoRent', {
      environmentRoot: env, hasSymbol: index({ ContosoRent: ['menu-item-display', 'menu-item-output'] }),
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('"display:ContosoRent" or "output:ContosoRent"');
  });

  it('assumes a display menu item, and says so, when the index does not know it', async () => {
    const r = await deepLinkAnswer('ContosoRentNew', { environmentRoot: env, hasSymbol: index({}) });
    expect(r.text).toContain(`${ROOT}?mi=ContosoRentNew`);
    expect(r.text).toContain('assumed a display menu item');
  });

  it('uses the default company unless the target names one', async () => {
    const base = { environmentRoot: env, defaultCompany: 'usmf' };
    expect((await deepLinkAnswer('display:CustTable', base)).text).toContain('?cmp=USMF&mi=CustTable');
    expect((await deepLinkAnswer('display:CustTable@DEMF', base)).text).toContain('?cmp=DEMF&mi=CustTable');
    expect((await deepLinkAnswer('display:CustTable', { environmentRoot: env })).text).toContain('default company');
  });

  it('is an error, naming where the URL is read from, when no environment is known', async () => {
    const r = await deepLinkAnswer('display:CustTable', { environmentRoot: async () => null });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('CloudInstanceURL');
    expect(r.text).toContain('Infrastructure.HostUrl');
  });
});

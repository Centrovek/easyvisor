import { describe, it, expect } from 'vitest';
// @ts-ignore no Node types in this project
import { execFileSync, spawnSync } from 'node:child_process';
// @ts-ignore
import { createHash } from 'node:crypto';
import { AGENT_SOURCE, AGENT_VERSION, Reader, agentLine, agentNeed, bootLine, installScript, older, scriptLine, typed } from './agentproto';

const line = (o: object) => '\x1eEV:' + btoa(JSON.stringify(o)) + '\n';

describe('reading the console', () => {
  it('finds messages however they are cut up', () => {
    const all = 'root@pve:~# ' + line({ hello: { version: '1' } }) + line({ id: 1, ok: true });
    for (const n of [1, 3, 7, 1000]) {
      const r = new Reader();
      const got = [];
      for (let i = 0; i < all.length; i += n) got.push(...r.push(all.slice(i, i + n)));
      expect(got).toEqual([{ msg: { hello: { version: '1' } } }, { msg: { id: 1, ok: true } }]);
    }
  });
  it("isn't fooled by the shell echoing the command", () => expect(new Reader().push(bootLine + '\r\n')).toEqual([]));
  it('reads what is installed', () => {
    expect(new Reader().push('\x1eEV:boot none\r\n\x1eEV:boot 0.1.0\n')).toEqual([{ boot: 'none' }, { boot: '0.1.0' }]);
    expect(new Reader().push('\x1eEV:install folder\n')).toEqual([{ install: 'folder' }]);
  });
  it('drops lines that make no sense', () => expect(new Reader().push('\x1eEV:%%%\n')).toEqual([]));
  it('knows a prompt from a login', () => {
    const p = new Reader(); p.push('Last login: Tue\r\n\x1b[?2004h\x1b]0;root@pve: ~\x07root@pve:~# ');
    expect([p.atPrompt, p.asksLogin]).toEqual([true, false]);
    const l = new Reader(); l.push('\r\npve login: ');
    expect([l.atPrompt, l.asksLogin]).toEqual([false, true]);
  });
});

describe('talking', () => {
  it('sends long text in pieces with their length', () => {
    expect(typed('hello')).toEqual(['0:5:hello']);
    expect(typed('abcde', 2)).toEqual(['0:2:ab', '0:2:cd', '0:1:e']);
  });
  it('keeps text that is not plain ASCII', () => expect(new Reader().push('\x1eEV:' + agentLine({ a: 'é…' }))).toEqual([{ msg: { a: 'é…' } }]));
});

describe('the agent on the node', () => {
  it('compares versions by number', () => {
    expect(older('0.9.0', '0.10.0')).toBe(true);
    expect(older('0.10.0', '0.9.9')).toBe(false);
    expect(older('1.0', '1.0.0')).toBe(false);
  });
  it('installs, updates or runs', () => {
    expect(agentNeed('none')).toBe('install');
    expect(agentNeed('broken')).toBe('update');
    expect(agentNeed('0.0.1')).toBe('update');
    expect(agentNeed(AGENT_VERSION)).toBe('run');
    expect(agentNeed('99.0.0')).toBe('run');
  });
  it('is the script itself', () => expect(execFileSync('perl', ['-', 'version'], { input: AGENT_SOURCE }).toString().trim()).toBe(AGENT_VERSION));
  it('has scripts a plain sh can read', () => {
    const sha = createHash('sha256').update(AGENT_SOURCE).digest('hex');
    expect(spawnSync('sh', ['-n'], { input: installScript(AGENT_SOURCE, sha) }).status).toBe(0);
    expect(spawnSync('sh', ['-n'], { input: bootLine.replace('\r', '\n') }).status).toBe(0);
    expect(atob(scriptLine('exec x').trim())).toBe('exec x');
  });
});

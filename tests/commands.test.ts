import { describe, expect, it } from 'vitest';
import { makeShell } from './harness';

describe('mkdir', () => {
  it('creates one and many directories', async () => {
    const { run, fs, home } = makeShell();
    expect(await run('mkdir a b c')).toBe('');
    expect(['a', 'b', 'c'].every((d) => fs.isDir(`${home}/${d}`))).toBe(true);
  });
  it('fails without -p on missing parent, works with -p and -v', async () => {
    const { run, fs, home } = makeShell();
    expect(await run('mkdir x/y')).toBe("mkdir: cannot create directory 'x/y': No such file or directory\n");
    expect(await run('mkdir -pv x/y')).toBe("mkdir: created directory 'x'\nmkdir: created directory 'x/y'\n");
    expect(fs.isDir(`${home}/x/y`)).toBe(true);
    expect(await run('mkdir x')).toBe("mkdir: cannot create directory 'x': File exists\n");
    expect(await run('mkdir -p x')).toBe('');
  });
  it('sets mode with -m', async () => {
    const { run, fs, home } = makeShell();
    await run('mkdir -m 700 secret');
    expect(fs.get(`${home}/secret`)!.mode).toBe(0o700);
    expect(await run('mkdir -m abc z')).toBe("mkdir: invalid mode 'abc'\n");
  });
  it('denies writing into system directories', async () => {
    const { run } = makeShell();
    expect(await run('mkdir /etc/x')).toBe("mkdir: cannot create directory '/etc/x': Permission denied\n");
  });
});

describe('files', () => {
  it('touch, echo, cat, redirections', async () => {
    const { run, fs, home } = makeShell();
    await run('touch f1.txt f2.txt');
    expect(fs.isFile(`${home}/f1.txt`) && fs.isFile(`${home}/f2.txt`)).toBe(true);
    await run('echo "some text" > f1.txt');
    await run('echo more >> f1.txt');
    expect(await run('cat f1.txt')).toBe('some text\nmore\n');
    expect(await run('cat nope')).toBe('cat: nope: No such file or directory\n');
    expect(await run('cat Documents')).toBe('cat: Documents: Is a directory\n');
    expect(await run('echo hi > nodir/x')).toBe('bash: nodir/x: No such file or directory\n');
  });
  it('cat > file reads typed lines until Ctrl-D', async () => {
    const { sh, fs, home } = makeShell({ stdin: ['line 1', 'line 2'] });
    await sh.execute('cat > typed.txt');
    expect(fs.readFile(`${home}/typed.txt`)).toBe('line 1\nline 2\n');
  });
  it('rmdir only removes empty directories', async () => {
    const { run, fs, home } = makeShell();
    expect(await run('rmdir Documents')).toBe("rmdir: failed to remove 'Documents': Directory not empty\n");
    expect(await run('rmdir lab')).toBe('');
    expect(fs.exists(`${home}/lab`)).toBe(false);
    await run('mkdir -p a/b/c');
    await run('rmdir -p a/b/c');
    expect(fs.exists(`${home}/a`)).toBe(false);
  });
  it('rm with -r, -f, masks and write-protected prompt', async () => {
    const { run, fs, home } = makeShell({ answers: ['n', 'y'] });
    expect(await run('rm Documents')).toBe("rm: cannot remove 'Documents': Is a directory\n");
    await run('touch a.txt b.txt c.log');
    await run('rm *.txt');
    expect(fs.list(home)).toContain('c.log');
    expect(fs.exists(`${home}/a.txt`)).toBe(false);
    await run('chmod 444 c.log');
    expect(await run('rm c.log')).toBe("rm: remove write-protected regular empty file 'c.log'? ");
    expect(fs.exists(`${home}/c.log`)).toBe(true);
    await run('rm c.log');
    expect(fs.exists(`${home}/c.log`)).toBe(false);
    await run('rm -r Documents');
    expect(fs.exists(`${home}/Documents`)).toBe(false);
    expect(await run('rm -f nothing')).toBe('');
    expect(await run('rm -rf /')).toContain("it is dangerous to operate recursively on '/'");
  });
  it('shred -u removes, shred alone overwrites', async () => {
    const { run, fs, home } = makeShell();
    const before = fs.readFile(`${home}/Documents/notes.txt`);
    await run('shred Documents/notes.txt');
    const after = fs.readFile(`${home}/Documents/notes.txt`) as string;
    expect(after).not.toBe(before);
    expect(new TextEncoder().encode(after).length).toBe(new TextEncoder().encode(before as string).length);
    expect(await run('shred -uv Documents/report.txt')).toContain('removed');
    expect(fs.exists(`${home}/Documents/report.txt`)).toBe(false);
  });
});

describe('copy', () => {
  it('cp file, into dir, -r, -p', async () => {
    const { run, fs, home } = makeShell();
    await run('cp Documents/notes.txt n2.txt');
    expect(fs.readFile(`${home}/n2.txt`)).toBe(fs.readFile(`${home}/Documents/notes.txt`));
    await run('cp n2.txt lab/');
    expect(fs.isFile(`${home}/lab/n2.txt`)).toBe(true);
    expect(await run('cp Documents backup')).toBe("cp: -r not specified; omitting directory 'Documents'\n");
    await run('cp -r Documents backup');
    expect(fs.isFile(`${home}/backup/report.txt`)).toBe(true);
    await run('cp -r Documents backup');
    expect(fs.isDir(`${home}/backup/Documents`)).toBe(true);
    await run('cp -p Documents/notes.txt keep.txt');
    expect(fs.get(`${home}/keep.txt`)!.mtime).toBe(fs.get(`${home}/Documents/notes.txt`)!.mtime);
    await run('cp Documents/notes.txt fresh.txt');
    expect(fs.get(`${home}/fresh.txt`)!.mtime).not.toBe(fs.get(`${home}/Documents/notes.txt`)!.mtime);
    expect(await run('cp a b c')).toBe("cp: target 'c': No such file or directory\n");
  });
  it('rsync trailing slash semantics, -a, -v and skip', async () => {
    const { run, fs, home } = makeShell();
    expect(await run('rsync Documents bk')).toBe('skipping directory Documents\n');
    await run('rsync -r Documents bk');
    expect(fs.isFile(`${home}/bk/Documents/notes.txt`)).toBe(true);
    await run('rsync -a Documents/ bk2');
    expect(fs.isFile(`${home}/bk2/notes.txt`)).toBe(true);
    expect(fs.get(`${home}/bk2/notes.txt`)!.mtime).toBe(fs.get(`${home}/Documents/notes.txt`)!.mtime);
    const v = await run('rsync -av Documents bk3');
    expect(v).toContain('sending incremental file list\nDocuments/\nDocuments/notes.txt\n');
    const again = await run('rsync -av Documents bk3');
    expect(again.split('\n').slice(0, 3)).toEqual(['sending incremental file list', 'Documents/', '']);
  });
  it('mv renames and moves', async () => {
    const { run, fs, home } = makeShell();
    await run('mv system.log sys.log');
    expect(fs.isFile(`${home}/sys.log`)).toBe(true);
    await run('mv sys.log lab');
    expect(fs.isFile(`${home}/lab/sys.log`)).toBe(true);
  });
});

describe('navigation and text', () => {
  it('cd, pwd, ls', async () => {
    const { run } = makeShell();
    expect(await run('pwd')).toBe('/home/student\n');
    await run('cd Documents');
    expect(await run('pwd')).toBe('/home/student/Documents\n');
    await run('cd ..');
    expect(await run('ls | cat')).toBe('Documents\nDownloads\nPictures\nlab\nsystem.log\n');
    expect(await run('cd nope')).toBe('bash: cd: nope: No such file or directory\n');
    expect(await run('ls -l Documents')).toMatch(/^total 8\n-rw-r--r-- 1 student student/);
  });
  it('grep, head, wc, find, pipes', async () => {
    const { run } = makeShell();
    expect(await run('grep -c ERROR system.log | cat')).toBe('2\n');
    expect(await run('head -n 1 system.log | wc -l')).toBe('1\n');
    expect(await run('find . -name "*.txt" -type f | sort')).toBe('sort: command not found\n');
    expect(await run('find Documents -name "*.txt"')).toBe('Documents/notes.txt\nDocuments/report.txt\n');
    expect(await run('chmod u+x system.log && ls -l system.log | cat')).toMatch(/^-rwxr--r--/);
  });
  it('unknown command and syntax errors', async () => {
    const { run } = makeShell();
    expect(await run('foo')).toBe('foo: command not found\n');
    expect(await run('echo "x')).toContain('unexpected EOF');
    expect(await run('ls |')).toBe("bash: syntax error near unexpected token `newline'\n");
  });
});

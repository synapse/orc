import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { assertAvailable } from './execution.ts';

const git = (cwd:string,...args:string[]) => execFileSync('git',args,{
  cwd, encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:64*1024*1024,
});

export function isolatedCheckout(cwd:string) {
  const source = fs.realpathSync(cwd);
  if (fs.realpathSync(git(source,'rev-parse','--show-toplevel').trim()) !== source)
    throw Error('Isolation requires the Git repository root as the project folder.');
  if (git(source,'status','--porcelain','--untracked-files=normal').trim())
    throw Error('Isolation needs a clean repository. Commit or set aside local changes first.');
  const target = fs.mkdtempSync(path.join(path.dirname(source),path.basename(source)+'.orc-worktree-'));
  try {
    git(source,'worktree','add','--detach',target,'HEAD');
    return fs.realpathSync(target);
  } catch (error) {
    try { fs.rmdirSync(target); } catch { /* retain any partial checkout */ }
    throw error;
  }
}

// Hash the visible project, including untracked files and symlink targets, without following links.
export function workspaceDigest(cwd:string) {
  const root=fs.realpathSync(cwd);
  const hash=crypto.createHash('sha256').update(JSON.stringify(root));
  const files:string[]=[];
  let parent=root;
  while (!fs.existsSync(path.join(parent,'.git')) && path.dirname(parent)!==parent) parent=path.dirname(parent);
  if (fs.existsSync(path.join(parent,'.git'))) {
    hash.update(git(root,'ls-files','--stage','-z','--','.'));
    hash.update(git(root,'status','--porcelain=v2','--branch','--untracked-files=no','--','.'));
    for (const name of git(root,'ls-files','-z','--cached','--others','--exclude-standard','--','.').split('\0'))
      if (name) files.push(name);
  } else {
    const walk=(dir:string)=>{
      for (const f of fs.readdirSync(path.join(root,dir),{withFileTypes:true})) {
        const name=path.join(dir,f.name);
        if (!f.isDirectory()) files.push(name);
        else if (!['.git','node_modules','.venv'].includes(f.name)) walk(name);
      }
    };
    walk('');
  }
  const buffer=Buffer.allocUnsafe(65536);
  for (const name of files.sort()) {
    const file=path.join(root,name);
    const stat=fs.lstatSync(file,{throwIfNoEntry:false});
    hash.update(JSON.stringify([name,stat?.mode,stat?.size]));
    if (stat?.isSymbolicLink()) hash.update(JSON.stringify(fs.readlinkSync(file)));
    if (!stat?.isFile()) continue;
    const fd=fs.openSync(file,'r');
    try {
      let n;
      while ((n=fs.readSync(fd,buffer,0,buffer.length,null))) hash.update(buffer.subarray(0,n));
    } finally { fs.closeSync(fd); }
  }
  return hash.digest('hex');
}

// Publish before checking. Concurrent starters can both back off, but cannot both miss
// a conflicting claim. Private filenames prevent stale cleanup from deleting a new lease.
export function claimWorkspace(root?:string) {
  if (!root) return ()=>{};
  const folder=path.join(os.tmpdir(),'orc-claims-'+(process.getuid?.() ?? os.userInfo().username));
  fs.mkdirSync(folder,{recursive:true,mode:0o700});
  const file=path.join(folder,crypto.randomUUID()+'.json');
  const pending=file+'.pending';
  const release=()=>fs.rmSync(file,{force:true});
  try {
    fs.writeFileSync(pending,JSON.stringify({root,pid:process.pid}),{flag:'wx',mode:0o600});
    fs.renameSync(pending,file);
    for (const name of fs.readdirSync(folder)) {
      const other=path.join(folder,name);
      if (!name.endsWith('.json') || other===file) continue;
      let owner:{root:string;pid:number};
      try { owner=JSON.parse(fs.readFileSync(other,'utf8')); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code==='ENOENT') continue;
        throw error;
      }
      try { process.kill(owner.pid,0); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code==='ESRCH') {
          fs.rmSync(other,{force:true});
          continue;
        }
      }
      assertAvailable(root,[owner]);
    }
    return release;
  } catch (error) {
    release();
    fs.rmSync(pending,{force:true});
    throw error;
  }
}

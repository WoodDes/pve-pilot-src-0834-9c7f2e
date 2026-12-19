"""Read-only QA of completed local copies of hotfix Windows packages. No install or launch."""
import ctypes,hashlib,json,re,struct,sys
from ctypes import wintypes
from pathlib import Path
from contextlib import contextmanager
old,new,repo=map(lambda s:Path(s).resolve(),sys.argv[1:4])
config=json.loads((repo/'src-tauri/tauri.conf.json').read_text(encoding='utf8'))
semver=config['version'];base,_,rev=semver.partition('+');pe=[*map(int,base.split('.')),int(rev or '0')]
major,minor,patch,revision=pe
assert 0 <= revision <= 99 and 0 <= major <= 255 and 0 <= minor <= 255
assert 0 <= patch*100+revision <= 65535
assert config['bundle']['windows']['wix']['version']==f'{major}.{minor}.{patch*100+revision}'
for filename in ('package.json','package-lock.json'):
    package=json.loads((repo/filename).read_text(encoding='utf8'))
    assert package['version']==semver
    if 'packages' in package: assert package['packages']['']['version']==semver
import tomllib
native=repo/'src-tauri'
packages=tomllib.loads((native/'Cargo.lock').read_text(encoding='utf8'))['package']
for filename in ('Cargo.toml','crates/pilot-core/Cargo.toml'):
    package=tomllib.loads((native/filename).read_text(encoding='utf8'))['package']
    assert package['version']==semver
    assert [row['version'] for row in packages if row['name']==package['name']]==[semver]
msi=ctypes.WinDLL('msi'); H=ctypes.c_uint
def ck(rc):
    if rc: raise OSError(rc,'Windows Installer read query')
@contextmanager
def dbopen(p):
    db=H();ck(msi.MsiOpenDatabaseW(str(p),None,ctypes.byref(db)))
    try: yield db
    finally:msi.MsiCloseHandle(db)
def sql(db,s,n):
    vw=H();ck(msi.MsiDatabaseOpenViewW(db,s,ctypes.byref(vw)))
    try:
        ck(msi.MsiViewExecute(vw,0))
        out=[]
        while True:
            rc=H();err=msi.MsiViewFetch(vw,ctypes.byref(rc))
            if err==259:break
            ck(err)
            try:
                cols=[]
                for j in range(1,n+1):
                    buf=ctypes.create_unicode_buffer(2048);sz=wintypes.DWORD(len(buf));ck(msi.MsiRecordGetStringW(rc,j,buf,ctypes.byref(sz)));cols.append(buf.value)
                out.append(cols)
            finally:msi.MsiCloseHandle(rc)
        return out
    finally:msi.MsiViewClose(vw);msi.MsiCloseHandle(vw)
def installer(p):
    with dbopen(p) as d:
        props=dict(sql(d,'SELECT `Property`, `Value` FROM `Property`',2))
        upgrade=sql(d,'SELECT `UpgradeCode`, `VersionMin`, `VersionMax`, `Attributes`, `ActionProperty` FROM `Upgrade`',5)
        return {**{k:props[k] for k in ('ProductName','ProductVersion','ProductCode','UpgradeCode')},'upgrade':upgrade}
def vtuple(s):
    return tuple(map(int,s.split('.')[:3]))
def fixed(p):
    V=ctypes.WinDLL('version');size=V.GetFileVersionInfoSizeW(str(p),None);assert size
    buf=ctypes.create_string_buffer(size);assert V.GetFileVersionInfoW(str(p),0,size,buf)
    val=ctypes.c_void_p();n=wintypes.UINT()
    assert V.VerQueryValueW(buf,'\\',ctypes.byref(val),ctypes.byref(n))
    sig,sv,fa,fb,pa,pb=struct.unpack_from('<6I',ctypes.string_at(val,n.value));assert sig==0xFEEF04BD
    return [[x>>16,x&65535,y>>16,y&65535] for x,y in [(fa,fb),(pa,pb)]]
def one(folder,pattern):
    v=list(folder.glob(pattern));assert len(v)==1,v;return v[0]
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
x=one(new,'tarkov-pve-pilot.exe')
if (new/'bundle').is_dir():
    ms=one(new/'bundle'/'msi',f'*{semver}*.msi');ns=one(new/'bundle'/'nsis',f'*{semver}*-setup.exe')
else:
    ms=one(new,'*.msi');ns=one(new,'*-setup.exe')
a,b=installer(one(old,'*.msi')),installer(ms)
assert a['UpgradeCode'].upper()==b['UpgradeCode'].upper()
assert a['ProductCode'].upper()!=b['ProductCode'].upper()
assert vtuple(b['ProductVersion'])>vtuple(a['ProductVersion'])
def inrange(u):
    code,lo,hi,attr,prop=u;bits=int(attr or 0)
    return code.upper()==a['UpgradeCode'].upper() and not bits&2 and (not lo or vtuple(a['ProductVersion'])>vtuple(lo) or bool(bits&256) and vtuple(a['ProductVersion'])==vtuple(lo)) and (not hi or vtuple(a['ProductVersion'])<vtuple(hi) or bool(bits&512) and vtuple(a['ProductVersion'])==vtuple(hi))
assert any(inrange(u) for u in b['upgrade']),b['upgrade']
blob=x.read_bytes();off=struct.unpack_from('<I',blob,60)[0];assert blob[off:off+6]==b'PE\x00\x00\x64\x86'
assets=[f.name for f in (repo/'dist/assets').iterdir() if f.suffix in ('.js','.css')]
assert assets and all(name.encode() in blob for name in assets)
assert fixed(x)==[pe,pe]
assert fixed(one(old,"tarkov-pve-pilot.exe"))[0] < pe
assert b['ProductVersion']==config['bundle']['windows']['wix']['version']
print(json.dumps({'oldMSI':a,'newMSI':b,'PE_numeric':fixed(x),'assets':len(assets),'files':[{'name':p.name,'sha256':sha(p),'bytes':p.stat().st_size} for p in [x,ms,ns]]},indent=2))

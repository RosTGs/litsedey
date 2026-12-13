"""Optional, local PSD2Live CLI handoff. This builds a separate rig from artwork."""
import json
import os
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

from .model import uid
from .audit import audit

def engine():
    app = 'PSD2Live.app/Contents/MacOS/PSD2Live'
    candidates = [os.environ.get('LITSEDEY_PSD2LIVE'), shutil.which('psd2live'),
                  Path('/Applications')/app]
    return next((str(Path(f).resolve()) for f in candidates
                 if f and Path(f).is_file() and os.access(f, os.X_OK)), None)

def compile_project(store, project, kind):
    exe = engine()
    if not exe:
        raise ValueError('Установите PSD2Live или задайте путь к программе в LITSEDEY_PSD2LIVE.')
    if kind not in ('vtube-studio','cmo3','moc3'):
        raise ValueError('Неизвестный формат')
    if not project['layers']:
        raise ValueError('Добавьте рисунок со слоями.')
    with tempfile.TemporaryDirectory(prefix='litsedey-') as tmp:
        root=Path(tmp).resolve()
        out=root/'output'
        source=root/'Avatar.psd'
        # Keep temporary PSD and any failed compilations outside exports.
        store.path('exports',store.export(project,'psd')['file']).replace(source)
        try:
            command=[exe,'export',str(source),'--target',kind,'--output',str(out)]
            # Explicit flags preserve hidden alternate drawables in PSD2Live 3.11.
            if kind in ('moc3', 'vtube-studio'):
                command.extend(['--set','hidden_parts=true','--set','hidden_meshes=true'])
            result=subprocess.run(command,
                                  cwd=root,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,
                                  text=True,errors='replace',timeout=180)
        except subprocess.TimeoutExpired:
            raise ValueError('Сборка заняла больше трёх минут. Уменьшите размер рисунка.') from None
        if result.returncode:
            raise ValueError('Ошибка PSD2Live. '+result.stdout[-280:])
        report=next(out.rglob('*.report.json'),None)
        losses=json.loads(report.read_text()).get('losses',[]) if report else None
        if kind in ('vtube-studio','moc3'):
            model=next(out.rglob('*.model3.json'),None)
            if not model or not audit(model)['ok']:
                raise ValueError('Модель собрана не полностью. Проверьте ресурсы в PSD.')
            moc=model.parent/json.loads(model.read_text())['FileReferences']['Moc']
            if not moc.read_bytes().startswith(b'MOC3'):
                raise ValueError('Сборщик не выдал MOC3')
        elif not any(f.stat().st_size for f in out.rglob('*.cmo3')):
            raise ValueError('Сборщик не выдал CMO3')
        name='Avatar-'+uid()[:9]+'-'+kind+'.zip'
        with zipfile.ZipFile(root/name,'w',zipfile.ZIP_DEFLATED) as z:
            for f in sorted(out.rglob('*')):
                if f.is_file() and f.resolve().is_relative_to(out):
                    z.write(f,'Avatar/'+f.relative_to(out).as_posix())
            z.writestr('README.txt','Модель создана PSD2Live из PSD. Движения собраны заново. '
                       'Свет и исходные привязки Лицедея хранятся в .l2dstudio.zip. '
                       'Проверьте внешний вид и захват в целевой программе.\n'+project.get('attribution',''))
        with zipfile.ZipFile(root/name) as archive:
            suffix = '.moc3' if kind in ('vtube-studio','moc3') else '.cmo3'
            if archive.testzip() or not any(n.endswith(suffix) for n in archive.namelist()):
                raise ValueError('Не удалось упаковать модель')
        entry = (model if kind!='cmo3' else next(out.rglob('*.cmo3'))).relative_to(out).as_posix()
        shutil.copyfile(root/name,store.path('exports',name))
    return dict(file=name,url='/exports/'+name,losses=losses,format=kind,
                entry='Avatar/'+entry)


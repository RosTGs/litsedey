"""Translate a single model3 runtime archive in a separate local process."""
import io
from pathlib import Path, PurePosixPath
import subprocess
import sys
import tempfile
import zipfile

def open_project_archive(store, raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        if 'project.json' in z.namelist():
            return dict(project=store.import_bundle(raw),warnings=[])
        members=z.infolist()
        if len(members)>300 or sum(m.file_size for m in members)>256*1024**2:
            raise ValueError('Слишком большой runtime-архив')
        manifests=[m.filename for m in members if m.filename.endswith('.model3.json') and '__MACOSX/' not in m.filename]
        if len(manifests)!=1:
            raise ValueError('В ZIP нужен один model3.json со всеми ресурсами или project.json')
        if sys.platform!='darwin':
            raise ValueError('Для импорта MOC3 требуется установленный Cubism Core на macOS')
        with tempfile.TemporaryDirectory() as temp:
            root=Path(temp)/'source'
            root.mkdir()
            for member in members:
                path=PurePosixPath(member.filename)
                if path.is_absolute() or '..' in path.parts or '\\' in member.filename:
                    raise ValueError('Недопустимый путь в runtime-архиве')
                if member.is_dir() or (path.suffix.lower() not in ('.json','.moc3','.png')
                                       and path.name not in ('ATTRIBUTION.md','ASSET-LICENSE.md')):
                    continue
                file=root/path
                file.parent.mkdir(parents=True,exist_ok=True)
                with file.open('xb') as stream:
                    stream.write(z.read(member))
            output=Path(temp)/'output'
            worker=Path(__file__).resolve().parents[1]/'tools/import_runtime.py'
            completed=subprocess.run([sys.executable,str(worker),str(root/manifests[0]),str(output)],
                                     capture_output=True,text=True,timeout=180)
            if completed.returncode:
                detail=completed.stderr.strip().splitlines()
                raise ValueError('Ошибка импорта runtime. '+(detail[-1][:300] if detail else 'Core завершился с ошибкой'))
            bundle,=output.glob('*.l2dstudio.zip')
            project=store.import_bundle(bundle.read_bytes())
    return dict(project=project,warnings=['Сетки и ключевые формы восстановлены через Core. Настройки движения доступны в разделе физики.'])

#!/usr/bin/env python3
"""สร้าง hooks/locales.fixture.ts จาก locales/*.json ให้ test ใช้ (test อ่านไฟล์จริงไม่ได้)
รันใหม่ทุกครั้งที่แก้ไฟล์ภาษา: python3 scripts/sync-test-locales.py"""
import json, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
data = {p.stem: json.loads(p.read_text(encoding='utf-8')) for p in sorted((root / 'locales').glob('*.json'))}
out = root / 'hooks' / 'locales.fixture.ts'
out.write_text('// สร้างอัตโนมัติจาก locales/*.json ด้วย scripts/sync-test-locales.py — อย่าแก้ไฟล์นี้เอง\n'
               'export const LOCALES: Record<string, Record<string, string>> = '
               + json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(f'wrote {out.relative_to(root)}: {", ".join(data)}')

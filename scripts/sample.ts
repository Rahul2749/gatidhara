import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'

mkdirSync('data/sample', { recursive: true })
execFileSync('pdftoppm', [
  '-jpeg', '-jpegopt', 'quality=90', '-scale-to', '3200',
  'New  Gatidhara 1-2.pdf', 'data/sample/page'
], { stdio: 'inherit' })
execFileSync('pdftoppm', [
  '-jpeg', '-jpegopt', 'quality=85', '-scale-to', '350',
  'New  Gatidhara 1-2.pdf', 'data/sample/thumb'
], { stdio: 'inherit' })
console.log('Sample ready. Start npm run dev to preview it.')

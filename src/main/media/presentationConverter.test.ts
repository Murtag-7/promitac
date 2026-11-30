import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PresentationError } from '@core/media/presentation'
import {
  type ConverterSystem,
  type ExecFn,
  type ExecResult,
  KEYNOTE_SCRIPT,
  POWERPOINT_MAC_SCRIPT,
  POWERPOINT_WINDOWS_SCRIPT,
  PresentationConverter,
  convertPresentation,
  fileUrl,
  findConverters,
  keynoteCommand,
  libreOfficeCommand,
  nodeExec,
  powerPointMacCommand,
  powerPointWindowsCommand
} from './presentationConverter'

const OK: ExecResult = { code: 0, stdout: '', stderr: '', timedOut: false }
const PDF = '%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n'

interface Call {
  file: string
  args: string[]
  env?: Record<string, string | undefined>
}

function fakeSystem(
  overrides: Partial<ConverterSystem> & { files?: string[]; run?: (call: Call) => ExecResult } = {}
): ConverterSystem & { calls: Call[] } {
  const files = new Set(overrides.files ?? [])
  const calls: Call[] = []
  const exec: ExecFn = async (file, args, options) => {
    const call = { file, args, env: options.env }
    calls.push(call)
    return overrides.run ? overrides.run(call) : { ...OK, code: 1 }
  }
  return {
    platform: 'linux',
    env: { PATH: '/usr/local/bin:/usr/bin' },
    homeDir: '/home/kazatel',
    tmpDir: tmpdir(),
    exists: async (p) => files.has(p),
    listDir: async () => [],
    ...overrides,
    exec,
    calls
  }
}

describe('command building', () => {
  it('runs LibreOffice headless with a private profile and the paths as plain arguments', () => {
    const cmd = libreOfficeCommand(
      '/usr/bin/soffice',
      '/tmp/w/prezentace-1.pptx',
      '/tmp/w/out',
      '/tmp/w/lo profile',
      'linux'
    )
    expect(cmd.file).toBe('/usr/bin/soffice')
    expect(cmd.args).toEqual([
      '-env:UserInstallation=file:///tmp/w/lo%20profile',
      '--headless',
      '--invisible',
      '--nologo',
      '--nodefault',
      '--nofirststartwizard',
      '--nolockcheck',
      '--norestore',
      '--convert-to',
      'pdf',
      '--outdir',
      '/tmp/w/out',
      '/tmp/w/prezentace-1.pptx'
    ])
    expect(cmd.output).toBe('/tmp/w/out/prezentace-1.pdf')
  })

  it('builds Windows paths and profile URLs for LibreOffice', () => {
    const cmd = libreOfficeCommand(
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
      'C:\\Users\\Jiří\\AppData\\Local\\Temp\\w\\prezentace-1.odp',
      'C:\\Users\\Jiří\\AppData\\Local\\Temp\\w\\out',
      'C:\\Users\\Jiří\\AppData\\Local\\Temp\\w\\lo-profile',
      'win32'
    )
    expect(cmd.args[0]).toBe(
      '-env:UserInstallation=file:///C:/Users/Ji%C5%99%C3%AD/AppData/Local/Temp/w/lo-profile'
    )
    expect(cmd.output).toBe('C:\\Users\\Jiří\\AppData\\Local\\Temp\\w\\out\\prezentace-1.pdf')
    expect(fileUrl('/tmp/a#b?c', 'darwin')).toBe('file:///tmp/a%23b%3Fc')
  })

  it('drives PowerPoint on Windows through an encoded script; paths only in the environment', () => {
    const input = 'C:\\Temp\\w\\prezentace-1.pptx'
    const output = "C:\\Temp\\w\\it's $(evil).pdf"
    const cmd = powerPointWindowsCommand('C:\\Windows\\System32\\powershell.exe', input, output)
    expect(cmd.args.slice(0, 5)).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand'
    ])
    expect(Buffer.from(cmd.args[5]!, 'base64').toString('utf16le')).toBe(POWERPOINT_WINDOWS_SCRIPT)
    expect(cmd.args.join(' ')).not.toContain('evil')
    expect(cmd.env).toEqual({ PROMITAC_CONVERT_SOURCE: input, PROMITAC_CONVERT_TARGET: output })
    expect(cmd.output).toBe(output)
  })

  it('opens read-only without a window, saves as PDF (32) and quits only a PowerPoint it started', () => {
    const script = POWERPOINT_WINDOWS_SCRIPT
    expect(script).toContain('New-Object -ComObject PowerPoint.Application')
    expect(script).toContain('$app.Presentations.Open($source, -1, 0, 0)')
    expect(script).toContain('$presentation.SaveAs($target, 32)')
    expect(script).toContain('$presentation.Close()')
    expect(script).toMatch(/if \(-not \$wasRunning\).*\$app\.Quit\(\)/)
    expect(script).toContain('Get-Process -Name POWERPNT')
    expect(script).not.toMatch(/\$app\.Visible/)
  })

  it('passes paths to osascript as argv, never inside the AppleScript source', () => {
    const input = '/Users/eva/Library/Containers/x/prezentace-1.pptx'
    const output = '/tmp/w/"quoted" & stuff.pdf'
    const ppt = powerPointMacCommand('/usr/bin/osascript', input, output)
    expect(ppt.args.slice(-3)).toEqual([input, output, 'prezentace-1.pptx'])
    expect(ppt.args.filter((a, i) => i % 2 === 0 && i < POWERPOINT_MAC_SCRIPT.length * 2)).toEqual(
      POWERPOINT_MAC_SCRIPT.map(() => '-e')
    )
    expect(POWERPOINT_MAC_SCRIPT.join('\n')).toContain('save thePresentation in targetHfs as save as PDF')
    expect(POWERPOINT_MAC_SCRIPT.join('\n')).toContain('if not wasRunning')
    const key = keynoteCommand('/usr/bin/osascript', input, output)
    expect(key.args.slice(-2)).toEqual([input, output])
    expect(KEYNOTE_SCRIPT.join('\n')).toContain('export theDocument to targetFile as PDF')
    expect(KEYNOTE_SCRIPT.join('\n')).toContain('close theDocument saving no')
  })
})

describe('findConverters', () => {
  it('Linux: LibreOffice from PATH, the usual folders or /opt', async () => {
    expect(await findConverters(fakeSystem({ files: ['/usr/bin/soffice'] }), 'a.pptx')).toEqual([
      { id: 'libreoffice', executable: '/usr/bin/soffice' }
    ])
    expect(
      await findConverters(
        fakeSystem({ env: { PATH: '/home/kazatel/bin' }, files: ['/home/kazatel/bin/libreoffice'] }),
        'a.odp'
      )
    ).toEqual([{ id: 'libreoffice', executable: '/home/kazatel/bin/libreoffice' }])
    const opt = fakeSystem({
      env: {},
      files: ['/opt/libreoffice24.8/program/soffice'],
      listDir: async (p) => (p === '/opt' ? ['google', 'libreoffice24.8'] : [])
    })
    expect(await findConverters(opt, 'a.ppt')).toEqual([
      { id: 'libreoffice', executable: '/opt/libreoffice24.8/program/soffice' }
    ])
    expect(await findConverters(fakeSystem(), 'a.pptx')).toEqual([])
  })

  it('Windows: PowerPoint over COM first (when registered), then LibreOffice', async () => {
    const sys = fakeSystem({
      platform: 'win32',
      env: { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', Path: 'C:\\Windows' },
      files: [
        'C:\\Windows\\System32\\reg.exe',
        'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
        'C:\\Program Files\\LibreOffice\\program\\soffice.exe'
      ],
      run: (call) => ({ ...OK, code: call.args[1] === 'HKCR\\PowerPoint.Application\\CLSID' ? 0 : 1 })
    })
    expect(await findConverters(sys, 'Ohlášky.pptx')).toEqual([
      { id: 'powerpoint-win', executable: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' },
      { id: 'libreoffice', executable: 'C:\\Program Files\\LibreOffice\\program\\soffice.exe' }
    ])
    expect(sys.calls[0]).toMatchObject({
      file: 'C:\\Windows\\System32\\reg.exe',
      args: ['query', 'HKCR\\PowerPoint.Application\\CLSID']
    })
    // PowerPoint cannot open Keynote files – they go straight to LibreOffice.
    expect((await findConverters(sys, 'a.key')).map((c) => c.id)).toEqual(['libreoffice'])
  })

  it('Windows without PowerPoint and LibreOffice has nothing', async () => {
    const sys = fakeSystem({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' } })
    expect(await findConverters(sys, 'a.pptx')).toEqual([])
  })

  it('macOS: PowerPoint, Keynote, LibreOffice – Keynote first for .key, no Keynote for .odp', async () => {
    const sys = fakeSystem({
      platform: 'darwin',
      env: { PATH: '/usr/bin' },
      homeDir: '/Users/eva',
      files: [
        '/Applications/Microsoft PowerPoint.app',
        '/Users/eva/Applications/Keynote.app',
        '/Applications/LibreOffice.app/Contents/MacOS/soffice'
      ]
    })
    const ids = async (name: string) => (await findConverters(sys, name)).map((c) => c.id)
    expect(await ids('a.pptx')).toEqual(['powerpoint-mac', 'keynote', 'libreoffice'])
    expect(await ids('a.key')).toEqual(['keynote', 'libreoffice'])
    expect(await ids('a.odp')).toEqual(['powerpoint-mac', 'libreoffice'])
    expect((await findConverters(sys, 'a.pptx'))[0]!.executable).toBe('/usr/bin/osascript')
  })
})

describe('convertPresentation', () => {
  function sourceFile(name = 'Ohlášky 1. 12.pptx'): string {
    const dir = mkdtempSync(join(tmpdir(), 'promitac-conv-test-'))
    const path = join(dir, name)
    writeFileSync(path, 'pptx bytes')
    return path
  }
  const workDirs = (root: string) => readdirSync(root).filter((d) => d.startsWith('promitac-prezentace-'))

  it('fails with no-converter when nothing is installed', async () => {
    await expect(convertPresentation(sourceFile(), fakeSystem())).rejects.toMatchObject({
      code: 'no-converter'
    })
  })

  it('converts a private copy and cleans up afterwards', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'promitac-conv-root-'))
    const source = sourceFile()
    const sys = fakeSystem({
      tmpDir: tmp,
      files: ['/usr/bin/soffice'],
      run: (call) => {
        const input = call.args[call.args.length - 1]!
        expect(input).not.toBe(source)
        expect(readFileSync(input, 'utf8')).toBe('pptx bytes')
        expect(input).toMatch(/prezentace-[0-9a-f]{8}\.pptx$/)
        const outDir = call.args[call.args.indexOf('--outdir') + 1]!
        writeFileSync(join(outDir, input.split('/').pop()!.replace('.pptx', '.pdf')), PDF)
        return OK
      }
    })
    const result = await convertPresentation(source, sys)
    expect(result.converter).toBe('libreoffice')
    expect(readFileSync(result.pdfPath, 'utf8')).toBe(PDF)
    expect(workDirs(tmp)).toHaveLength(1)
    await result.cleanup()
    expect(workDirs(tmp)).toHaveLength(0)
    expect(existsSync(source)).toBe(true)
  })

  it('falls back to the next converter when one fails', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'promitac-conv-root-'))
    const sys = fakeSystem({
      platform: 'darwin',
      tmpDir: tmp,
      homeDir: '/Users/eva',
      files: ['/Applications/Microsoft PowerPoint.app', '/Applications/Keynote.app'],
      run: (call) => {
        const isKeynote = call.args.some((a) => a.includes('com.apple.iWork.Keynote'))
        if (!isKeynote) return { ...OK, code: 1, stderr: 'execution error: -1743' }
        writeFileSync(call.args[call.args.length - 1]!, PDF)
        return OK
      }
    })
    const attempts: string[] = []
    const result = await convertPresentation(sourceFile(), sys, { onAttempt: (id) => attempts.push(id) })
    expect(attempts).toEqual(['powerpoint-mac', 'keynote'])
    expect(result.converter).toBe('keynote')
    await result.cleanup()
  })

  it('reports failed with details when no converter produced a PDF', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'promitac-conv-root-'))
    const sys = fakeSystem({
      tmpDir: tmp,
      files: ['/usr/bin/soffice'],
      run: (call) => {
        const outDir = call.args[call.args.indexOf('--outdir') + 1]!
        writeFileSync(join(outDir, 'garbage.pdf'), 'not a pdf')
        return OK
      }
    })
    const err = await convertPresentation(sourceFile(), sys, { settleMs: 0 }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(PresentationError)
    expect((err as PresentationError).code).toBe('failed')
    expect((err as Error).message).toContain('libreoffice: no PDF written')
    expect(workDirs(tmp)).toHaveLength(0)
  })

  it('reports timeout when every converter ran out of time', async () => {
    const sys = fakeSystem({
      files: ['/usr/bin/soffice'],
      run: () => ({ code: null, stdout: '', stderr: '', timedOut: true })
    })
    await expect(convertPresentation(sourceFile(), sys, { timeoutMs: 10 })).rejects.toMatchObject({
      code: 'timeout'
    })
  })

  it('runs one conversion at a time', async () => {
    let running = 0
    let maxRunning = 0
    const sys = fakeSystem({ files: ['/usr/bin/soffice'] })
    sys.exec = async (_file, args) => {
      running++
      maxRunning = Math.max(maxRunning, running)
      await new Promise((r) => setTimeout(r, 20))
      const input = args[args.length - 1]!
      const outDir = args[args.indexOf('--outdir') + 1]!
      writeFileSync(
        join(
          outDir,
          input
            .split('/')
            .pop()!
            .replace(/\.\w+$/, '.pdf')
        ),
        PDF
      )
      running--
      return OK
    }
    const converter = new PresentationConverter(() => sys)
    const results = await Promise.all([
      converter.convert(sourceFile('a.pptx')),
      converter.convert(sourceFile('b.odp'))
    ])
    expect(maxRunning).toBe(1)
    await Promise.all(results.map((r) => r.cleanup()))
  })
})

describe('nodeExec', () => {
  it('captures output and the exit code without a shell', async () => {
    const result = await nodeExec(
      process.execPath,
      ['-e', 'console.log(process.argv[1]); process.exit(3)', '$(echo hi) "x"'],
      {
        timeoutMs: 10_000
      }
    )
    expect(result).toMatchObject({ code: 3, timedOut: false })
    expect(result.stdout.trim()).toBe('$(echo hi) "x"')
  })

  it('kills a process that runs too long', async () => {
    const started = Date.now()
    const result = await nodeExec(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { timeoutMs: 300 })
    expect(result.timedOut).toBe(true)
    expect(Date.now() - started).toBeLessThan(5000)
  })

  it('reports a missing program', async () => {
    const result = await nodeExec('/definitely/not/here/soffice', [], { timeoutMs: 1000 })
    expect(result).toMatchObject({ code: null, error: 'ENOENT' })
  })
})

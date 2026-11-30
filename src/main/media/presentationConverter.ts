import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { access, copyFile, mkdir, mkdtemp, open, readdir, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { posix, win32 } from 'node:path'
import { extensionOf, looksLikePdf } from '@core/media/model'
import { PresentationError } from '@core/media/presentation'

/**
 * Converts PowerPoint / Keynote / Impress presentations to PDF with whatever is installed:
 * PowerPoint (Windows: COM through PowerShell, macOS: AppleScript), Keynote (AppleScript) or
 * LibreOffice (`soffice --headless --convert-to pdf`). File names never go through a shell: they
 * are passed as process arguments (LibreOffice, osascript) or environment variables (PowerShell).
 */

export interface ExecOptions {
  timeoutMs: number
  env?: Record<string, string | undefined>
}

export interface ExecResult {
  /** Exit code; null when the process could not start or was killed. */
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  /** Spawn error code (e.g. ENOENT) when the process could not start. */
  error?: string
}

export type ExecFn = (file: string, args: string[], options: ExecOptions) => Promise<ExecResult>

export type ConverterId = 'powerpoint-win' | 'powerpoint-mac' | 'keynote' | 'libreoffice'

/** An installed converter and the executable that runs it. */
export interface ConverterCandidate {
  id: ConverterId
  /** powershell.exe, osascript or soffice. */
  executable: string
}

/** Everything the converter needs from the system – injected so detection is unit-testable. */
export interface ConverterSystem {
  platform: NodeJS.Platform
  env: Record<string, string | undefined>
  homeDir: string
  tmpDir: string
  exec: ExecFn
  /** True when the file or folder exists. */
  exists(path: string): Promise<boolean>
  /** Entry names of a folder ([] when it does not exist). */
  listDir(path: string): Promise<string[]>
}

export interface ConvertedPdf {
  pdfPath: string
  converter: ConverterId
  /** Remove the temporary folder(s) of the conversion. */
  cleanup(): Promise<void>
}

export const DEFAULT_TIMEOUT_MS = 120_000

const POWERPOINT_EXTENSIONS = ['pptx', 'ppt', 'pps', 'ppsx', 'odp']
const KEYNOTE_EXTENSIONS = ['pptx', 'ppt', 'pps', 'ppsx', 'key']
const POWERPOINT_MAC_BUNDLE = 'com.microsoft.Powerpoint'
const KEYNOTE_BUNDLE = 'com.apple.iWork.Keynote'

const pathApi = (platform: NodeJS.Platform) => (platform === 'win32' ? win32 : posix)

// ---- Detection ----

/** Where LibreOffice is usually installed (besides PATH). */
export function libreOfficeLocations(sys: Pick<ConverterSystem, 'platform' | 'env' | 'homeDir'>): string[] {
  const { platform, env, homeDir } = sys
  if (platform === 'win32') {
    const roots = [
      env.ProgramFiles,
      env.ProgramW6432,
      env['ProgramFiles(x86)'],
      'C:\\Program Files',
      'C:\\Program Files (x86)'
    ].filter((r): r is string => Boolean(r))
    const local = env.LOCALAPPDATA ? [win32.join(env.LOCALAPPDATA, 'Programs')] : []
    return unique([...roots, ...local].map((r) => win32.join(r, 'LibreOffice', 'program', 'soffice.exe')))
  }
  if (platform === 'darwin') {
    return [
      '/Applications/LibreOffice.app/Contents/MacOS/soffice',
      posix.join(homeDir, 'Applications/LibreOffice.app/Contents/MacOS/soffice')
    ]
  }
  return [
    '/usr/bin/soffice',
    '/usr/bin/libreoffice',
    '/usr/local/bin/soffice',
    '/usr/lib/libreoffice/program/soffice',
    '/usr/lib64/libreoffice/program/soffice',
    '/opt/libreoffice/program/soffice',
    '/snap/bin/libreoffice'
  ]
}

/** First LibreOffice executable found in PATH, the usual install folders or /opt/libreoffice*. */
export async function findLibreOffice(sys: ConverterSystem): Promise<string | null> {
  const p = pathApi(sys.platform)
  const names = sys.platform === 'win32' ? ['soffice.exe'] : ['soffice', 'libreoffice']
  const pathVar = sys.env.PATH ?? sys.env.Path ?? ''
  const dirs = pathVar.split(sys.platform === 'win32' ? ';' : ':').filter(Boolean)
  const candidates = [...dirs.flatMap((d) => names.map((n) => p.join(d, n))), ...libreOfficeLocations(sys)]
  if (sys.platform === 'linux') {
    for (const entry of (await sys.listDir('/opt')).sort().reverse()) {
      if (entry.toLowerCase().startsWith('libreoffice')) candidates.push(`/opt/${entry}/program/soffice`)
    }
  }
  for (const c of unique(candidates)) if (await sys.exists(c)) return c
  return null
}

/** A macOS app in /Applications or ~/Applications. */
async function findMacApp(sys: ConverterSystem, bundleName: string): Promise<string | null> {
  for (const dir of ['/Applications', posix.join(sys.homeDir, 'Applications')]) {
    const app = posix.join(dir, bundleName)
    if (await sys.exists(app)) return app
  }
  return null
}

/** Absolute path of a Windows system tool, or its bare name (found through PATH) when missing. */
async function windowsTool(sys: ConverterSystem, relative: string, name: string): Promise<string> {
  const root = sys.env.SystemRoot ?? sys.env.windir ?? 'C:\\Windows'
  const full = win32.join(root, relative)
  return (await sys.exists(full)) ? full : name
}

/** Is Microsoft PowerPoint registered for COM automation (PowerPoint.Application)? */
async function hasPowerPointCom(sys: ConverterSystem): Promise<boolean> {
  const reg = await windowsTool(sys, 'System32\\reg.exe', 'reg.exe')
  const result = await sys.exec(reg, ['query', 'HKCR\\PowerPoint.Application\\CLSID'], {
    timeoutMs: 15_000
  })
  return result.code === 0
}

/**
 * Converters that can open `sourceName`, in the order they are tried:
 * Windows – PowerPoint, LibreOffice; macOS – PowerPoint, Keynote, LibreOffice (Keynote first for
 * .key files); Linux – LibreOffice.
 */
export async function findConverters(
  sys: ConverterSystem,
  sourceName: string
): Promise<ConverterCandidate[]> {
  const ext = extensionOf(sourceName)
  const found: ConverterCandidate[] = []
  if (sys.platform === 'win32') {
    if (POWERPOINT_EXTENSIONS.includes(ext) && (await hasPowerPointCom(sys))) {
      const ps = await windowsTool(sys, 'System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'powershell.exe')
      found.push({ id: 'powerpoint-win', executable: ps })
    }
  } else if (sys.platform === 'darwin') {
    const mac: ConverterCandidate[] = []
    if (POWERPOINT_EXTENSIONS.includes(ext) && (await findMacApp(sys, 'Microsoft PowerPoint.app')))
      mac.push({ id: 'powerpoint-mac', executable: '/usr/bin/osascript' })
    if (KEYNOTE_EXTENSIONS.includes(ext) && (await findMacApp(sys, 'Keynote.app')))
      mac.push({ id: 'keynote', executable: '/usr/bin/osascript' })
    if (ext === 'key') mac.reverse()
    found.push(...mac)
  }
  const soffice = await findLibreOffice(sys)
  if (soffice) found.push({ id: 'libreoffice', executable: soffice })
  return found
}

// ---- Commands ----

export interface ConvertCommand {
  file: string
  args: string[]
  env?: Record<string, string | undefined>
  /** Where the PDF appears when the command succeeds. */
  output: string
}

/** `file://` URL of a local folder (LibreOffice wants its profile location as a URL). */
export function fileUrl(path: string, platform: NodeJS.Platform): string {
  const slashed = platform === 'win32' ? `/${path.replace(/\\/g, '/')}` : path
  return `file://${encodeURI(slashed).replace(/#/g, '%23').replace(/\?/g, '%3F')}`
}

/**
 * LibreOffice in headless mode with its own throw-away profile, so it neither collides with a
 * LibreOffice window the user has open nor shows the first-start wizard.
 */
export function libreOfficeCommand(
  soffice: string,
  input: string,
  outDir: string,
  profileDir: string,
  platform: NodeJS.Platform
): ConvertCommand {
  const p = pathApi(platform)
  const base = p.basename(input)
  const stem = base.includes('.') ? base.slice(0, base.lastIndexOf('.')) : base
  return {
    file: soffice,
    args: [
      `-env:UserInstallation=${fileUrl(profileDir, platform)}`,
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
      outDir,
      input
    ],
    output: p.join(outDir, `${stem}.pdf`)
  }
}

/** PowerShell script driving PowerPoint over COM; paths come from environment variables. */
export const POWERPOINT_WINDOWS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$source = $env:PROMITAC_CONVERT_SOURCE',
  '$target = $env:PROMITAC_CONVERT_TARGET',
  '$failed = $false',
  '$wasRunning = @(Get-Process -Name POWERPNT -ErrorAction SilentlyContinue).Count -gt 0',
  '$app = $null',
  '$presentation = $null',
  'try {',
  '  $app = New-Object -ComObject PowerPoint.Application',
  '  # Presentations.Open(FileName, ReadOnly, Untitled, WithWindow): msoTrue = -1, msoFalse = 0',
  '  $presentation = $app.Presentations.Open($source, -1, 0, 0)',
  '  # 32 = ppSaveAsPDF',
  '  $presentation.SaveAs($target, 32)',
  '} catch {',
  '  [Console]::Error.WriteLine($_.Exception.Message)',
  '  $failed = $true',
  '} finally {',
  '  if ($null -ne $presentation) { try { $presentation.Close() } catch {} }',
  '  if ($null -ne $app) {',
  '    # Quit only a PowerPoint we started ourselves and that has nothing else open.',
  '    if (-not $wasRunning) { try { if ($app.Presentations.Count -eq 0) { $app.Quit() } } catch {} }',
  '    [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($app)',
  '  }',
  '}',
  'if ($failed) { exit 1 }',
  'exit 0'
].join('\r\n')

export function powerPointWindowsCommand(powershell: string, input: string, output: string): ConvertCommand {
  // -EncodedCommand (UTF-16LE, base64) keeps the script intact whatever the command-line quoting.
  const encoded = Buffer.from(POWERPOINT_WINDOWS_SCRIPT, 'utf16le').toString('base64')
  return {
    file: powershell,
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    env: { PROMITAC_CONVERT_SOURCE: input, PROMITAC_CONVERT_TARGET: output },
    output
  }
}

/** AppleScript for Microsoft PowerPoint on macOS. argv: source path, target path, source file name. */
export const POWERPOINT_MAC_SCRIPT = [
  'on run argv',
  'set sourcePath to item 1 of argv',
  'set targetPath to item 2 of argv',
  'set sourceName to item 3 of argv',
  'set sourceFile to POSIX file sourcePath',
  'set targetHfs to (POSIX file targetPath) as text',
  `set wasRunning to application id "${POWERPOINT_MAC_BUNDLE}" is running`,
  `tell application id "${POWERPOINT_MAC_BUNDLE}"`,
  'open sourceFile',
  'set waited to 0',
  'repeat until (exists presentation sourceName) or waited > 120',
  'delay 0.5',
  'set waited to waited + 1',
  'end repeat',
  'set thePresentation to presentation sourceName',
  'save thePresentation in targetHfs as save as PDF',
  'close thePresentation saving no',
  'if not wasRunning and (count of presentations) = 0 then quit',
  'end tell',
  'end run'
]

/** AppleScript for Keynote. argv: source path, target path. */
export const KEYNOTE_SCRIPT = [
  'on run argv',
  'set sourceFile to POSIX file (item 1 of argv)',
  'set targetFile to POSIX file (item 2 of argv)',
  `set wasRunning to application id "${KEYNOTE_BUNDLE}" is running`,
  `tell application id "${KEYNOTE_BUNDLE}"`,
  'set theDocument to open sourceFile',
  'export theDocument to targetFile as PDF',
  'close theDocument saving no',
  'if not wasRunning and (count of documents) = 0 then quit',
  'end tell',
  'end run'
]

function osascriptArgs(script: string[], argv: string[]): string[] {
  return [...script.flatMap((line) => ['-e', line]), ...argv]
}

export function powerPointMacCommand(osascript: string, input: string, output: string): ConvertCommand {
  return {
    file: osascript,
    args: osascriptArgs(POWERPOINT_MAC_SCRIPT, [input, output, posix.basename(input)]),
    output
  }
}

export function keynoteCommand(osascript: string, input: string, output: string): ConvertCommand {
  return { file: osascript, args: osascriptArgs(KEYNOTE_SCRIPT, [input, output]), output }
}

// ---- Conversion ----

export interface ConvertOptions {
  /** Per converter attempt (default 120 s). */
  timeoutMs?: number
  /** Called with the converter that is about to run (for logging). */
  onAttempt?: (id: ConverterId) => void
  /** How long to wait for the PDF after a converter exited successfully (default 5 s). */
  settleMs?: number
}

/** Exact path of PowerPoint's sandbox container on macOS (files there need no "Grant access"). */
function powerPointContainer(sys: ConverterSystem): string {
  return posix.join(sys.homeDir, 'Library/Containers', POWERPOINT_MAC_BUNDLE, 'Data')
}

async function readHead(path: string): Promise<Uint8Array | null> {
  try {
    const handle = await open(path, 'r')
    try {
      const buf = new Uint8Array(1024)
      const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
      return buf.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

/** Wait a moment for the PDF: on Windows soffice.exe can exit before soffice.bin wrote it. */
async function waitForPdf(path: string, waitMs: number): Promise<boolean> {
  const until = Date.now() + waitMs
  for (;;) {
    const head = await readHead(path)
    if (head && looksLikePdf(head)) return true
    if (Date.now() >= until) return false
    await new Promise((r) => setTimeout(r, 250))
  }
}

function summarize(result: ExecResult): string {
  if (result.timedOut) return 'timeout'
  if (result.error) return result.error
  const text = `${result.stderr}\n${result.stdout}`.replace(/\s+/g, ' ').trim()
  return `exit ${result.code ?? '?'}${text ? `: ${text.slice(-300)}` : ''}`
}

/**
 * Convert `source` (a file, or a Keynote package folder) to PDF with the first converter that
 * works. Throws PresentationError: `no-converter` when nothing is installed, `timeout` when every
 * converter ran out of time, otherwise `failed`.
 */
export async function convertPresentation(
  source: string,
  sys: ConverterSystem,
  options: ConvertOptions = {}
): Promise<ConvertedPdf> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const p = pathApi(sys.platform)
  const ext = extensionOf(source)
  const candidates = await findConverters(sys, source)
  if (candidates.length === 0) throw new PresentationError('no-converter', p.basename(source))

  const dirs: string[] = []
  const cleanup = async (): Promise<void> => {
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }).catch(() => undefined)))
  }
  const failures: string[] = []
  let allTimedOut = true
  try {
    const work = await mkdtemp(p.join(sys.tmpDir, 'promitac-prezentace-'))
    dirs.push(work)
    // A private copy with a plain ASCII name: nothing locks the user's file, PowerPoint can find
    // "its" window by name and LibreOffice names the PDF predictably.
    const isFile = (await stat(source)).isFile()
    const inputName = `prezentace-${randomBytes(4).toString('hex')}${ext ? `.${ext}` : ''}`
    const input = isFile ? p.join(work, inputName) : source
    if (isFile) await copyFile(source, input)

    for (const candidate of candidates) {
      options.onAttempt?.(candidate.id)
      const command = await commandFor(candidate, input, inputName, isFile, work, sys, dirs)
      await rm(command.output, { force: true }).catch(() => undefined)
      const result = await sys.exec(command.file, command.args, {
        timeoutMs,
        env: command.env ? { ...sys.env, ...command.env } : sys.env
      })
      if (!result.timedOut) allTimedOut = false
      const settle = result.code === 0 ? (options.settleMs ?? 5000) : 0
      const ok = !result.timedOut && (await waitForPdf(command.output, settle))
      if (ok) return { pdfPath: command.output, converter: candidate.id, cleanup }
      failures.push(`${candidate.id}: ${result.code === 0 ? 'no PDF written' : summarize(result)}`)
    }
  } catch (err) {
    await cleanup()
    throw err
  }
  await cleanup()
  throw new PresentationError(allTimedOut ? 'timeout' : 'failed', failures.join('; ').slice(0, 900))
}

async function commandFor(
  candidate: ConverterCandidate,
  input: string,
  inputName: string,
  isFile: boolean,
  work: string,
  sys: ConverterSystem,
  dirs: string[]
): Promise<ConvertCommand> {
  const p = pathApi(sys.platform)
  switch (candidate.id) {
    case 'libreoffice': {
      const outDir = p.join(work, 'libreoffice')
      await mkdir(outDir, { recursive: true })
      return libreOfficeCommand(candidate.executable, input, outDir, p.join(work, 'lo-profile'), sys.platform)
    }
    case 'powerpoint-win':
      return powerPointWindowsCommand(candidate.executable, input, p.join(work, 'powerpoint.pdf'))
    case 'keynote':
      return keynoteCommand(candidate.executable, input, p.join(work, 'keynote.pdf'))
    case 'powerpoint-mac': {
      // Sandboxed Office for Mac reads and writes its own container without asking for access.
      const container = powerPointContainer(sys)
      if (isFile && (await sys.exists(container))) {
        const base = p.join(container, 'tmp')
        await mkdir(base, { recursive: true })
        const dir = await mkdtemp(p.join(base, 'promitac-'))
        dirs.push(dir)
        const copy = p.join(dir, inputName)
        await copyFile(input, copy)
        return powerPointMacCommand(candidate.executable, copy, p.join(dir, 'powerpoint.pdf'))
      }
      return powerPointMacCommand(candidate.executable, input, p.join(work, 'powerpoint.pdf'))
    }
  }
}

// ---- Real system ----

/** Run a program without a shell; on timeout the whole process tree is killed. */
export const nodeExec: ExecFn = (file, args, { timeoutMs, env }) =>
  new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false
    const isWindows = process.platform === 'win32'
    let child: ChildProcess
    try {
      child = spawn(file, args, {
        env: (env ?? process.env) as NodeJS.ProcessEnv,
        windowsHide: true,
        // Own process group on POSIX so a timeout can kill soffice.bin started by the soffice script.
        detached: !isWindows,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    } catch (err) {
      resolve({ code: null, stdout, stderr, timedOut, error: (err as NodeJS.ErrnoException).code ?? 'spawn' })
      return
    }
    const append = (current: string, chunk: Buffer): string =>
      current.length > 64 * 1024 ? current : current + chunk.toString('utf8')
    child.stdout?.on('data', (c: Buffer) => (stdout = append(stdout, c)))
    child.stderr?.on('data', (c: Buffer) => (stderr = append(stderr, c)))
    const timer = setTimeout(() => {
      timedOut = true
      killTree(child, isWindows)
    }, timeoutMs)
    const finish = (code: number | null, error?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut, ...(error ? { error } : {}) })
    }
    child.on('error', (err: NodeJS.ErrnoException) => finish(null, err.code ?? err.message))
    child.on('close', (code) => finish(code))
  })

function killTree(child: ChildProcess, isWindows: boolean): void {
  if (!child.pid) return
  try {
    if (isWindows) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } else {
      process.kill(-child.pid, 'SIGKILL')
    }
  } catch {
    child.kill('SIGKILL')
  }
}

export function nodeConverterSystem(): ConverterSystem {
  return {
    platform: process.platform,
    env: process.env,
    homeDir: homedir(),
    tmpDir: tmpdir(),
    exec: nodeExec,
    exists: async (path) => {
      try {
        await access(path, constants.F_OK)
        return true
      } catch {
        return false
      }
    },
    listDir: async (path) => {
      try {
        return await readdir(path)
      } catch {
        return []
      }
    }
  }
}

/** Runs one conversion at a time (PowerPoint and LibreOffice do not like parallel jobs). */
export class PresentationConverter {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly system: () => ConverterSystem = nodeConverterSystem,
    private readonly options: ConvertOptions = {}
  ) {}

  convert(source: string): Promise<ConvertedPdf> {
    const run = this.queue.then(() => convertPresentation(source, this.system(), this.options))
    this.queue = run.catch(() => undefined)
    return run
  }
}

function unique<T>(values: T[]): T[] {
  return [...new Set(values)]
}

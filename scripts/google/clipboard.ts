import { spawn } from "node:child_process";

// Puts a secret on this computer's clipboard. It goes to the clipboard's own
// program through its input, never as an argument, which other programs and the
// terminal's history can see.

// Windows keeps a history of what's copied and can send it to other computers.
// These three names tell it, and programs that watch the clipboard, to leave
// this out (learn.microsoft.com/windows/win32/dataxchg/clipboard-formats).
const WINDOWS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$text = [Console]::In.ReadToEnd()
if ($text -eq '') { [System.Windows.Forms.Clipboard]::Clear(); exit 0 }
$data = New-Object System.Windows.Forms.DataObject
$data.SetData([System.Windows.Forms.DataFormats]::UnicodeText, $text)
foreach ($name in 'ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard') {
  $data.SetData($name, (New-Object System.IO.MemoryStream (, [byte[]](0, 0, 0, 0))))
}
[System.Windows.Forms.Clipboard]::SetDataObject($data, $true)
`;

type Program = [command: string, ...args: string[]];

const PROGRAMS: Partial<Record<NodeJS.Platform, Program>> = {
  win32: [
    "powershell.exe",
    "-NoProfile",
    "-NonInteractive",
    "-STA",
    "-EncodedCommand",
    Buffer.from(WINDOWS, "utf16le").toString("base64"),
  ],
  darwin: ["pbcopy"],
};

/** Copies `text`; an empty one clears the clipboard. Throws when it can't. */
export async function copy(
  text: string,
  program = PROGRAMS[process.platform],
): Promise<void> {
  if (!program)
    throw new Error(
      "Run this on Windows or a Mac: it hands the value over on the clipboard.",
    );
  const [command, ...args] = program;
  await new Promise<void>((resolve, reject) => {
    // What the program says is dropped, in case it repeats what it was given.
    const running = spawn(command, args, {
      stdio: ["pipe", "ignore", "ignore"],
      windowsHide: true,
    });
    const failed = () =>
      reject(new Error("The clipboard didn't take the value."));
    running.once("error", failed);
    running.once("exit", (code) => (code === 0 ? resolve() : failed()));
    running.stdin!.once("error", failed);
    running.stdin!.end(text);
  });
}

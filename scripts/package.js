// npm run dist: builds release/Archeos-win32-x64/Archeos.exe
// npm run dist -- --installer: also builds the installer and the archive, to attach to a published version
const path = require('path'),
  fs = require('fs');
const KEEP = /^\/(package\.json|LICENSE|src(\/.*)?|desktop(\/(main|preload|store|files)\.js|\/icon\.ico)?)$/;
const root = path.join(__dirname, '..');
(async () => {
  const { packager } = await import('@electron/packager');
  const { flipFuses, FuseVersion, FuseV1Options: Fuse } = await import('@electron/fuses');
  const [out] = await packager({
    dir: root,
    out: path.join(root, 'release'),
    name: 'Archeos',
    platform: 'win32',
    arch: 'x64',
    overwrite: true,
    asar: true,
    prune: false,
    icon: path.join(root, 'desktop', 'icon.ico'),
    ignore: f => f !== '' && !KEEP.test(f),
    appCopyright: 'Copyright © 2026 Archeos-Project',
    win32metadata: { CompanyName: 'Archeos', FileDescription: 'Archeos', ProductName: 'Archeos' }
  });
  const exe = path.join(out, 'Archeos.exe');
  // The program built can neither act as a Node interpreter nor load any code but its own
  await flipFuses(exe, {
    version: FuseVersion.V1,
    [Fuse.RunAsNode]: false,
    [Fuse.EnableNodeOptionsEnvironmentVariable]: false,
    [Fuse.EnableNodeCliInspectArguments]: false,
    [Fuse.OnlyLoadAppFromAsar]: true,
    [Fuse.GrantFileProtocolExtraPrivileges]: false
  });
  console.log('Application ready: ' + exe);
  if (!process.argv.includes('--installer')) return;
  const { build, Platform } = require('electron-builder'),
    dir = path.join(root, 'release', 'installer');
  fs.rmSync(dir, { recursive: true, force: true });
  const made = await build({
    prepackaged: out,
    targets: Platform.WINDOWS.createTarget(['nsis', 'zip']),
    publish: 'never',
    config: {
      appId: 'io.github.archeos-project.archeos',
      productName: 'Archeos',
      directories: { output: dir },
      artifactName: 'Archeos-${version}-${os}-${arch}.${ext}',
      win: { icon: path.join(root, 'desktop', 'icon.ico') },
      // Projects stay in %APPDATA%\Archeos after uninstalling
      nsis: {
        artifactName: 'Archeos-${version}-setup.${ext}',
        oneClick: false,
        perMachine: false,
        allowToChangeInstallationDirectory: true,
        deleteAppDataOnUninstall: false,
        differentialPackage: false,
        installerLanguages: ['en_US', 'fr_FR']
      }
    }
  });
  console.log(made.join('\n'));
})().catch(e => {
  console.error(/EBUSY|EPERM/.test(e.message) ? 'Close Archeos, then try again.' : e);
  process.exit(1);
});

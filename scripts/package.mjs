import { execFile } from 'node:child_process';
import { access, chmod, cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const run = promisify(execFile);
const project = fileURLToPath(new URL('../', import.meta.url));
const packaging = path.join(project, 'packaging');
const dependencies = [
  'libasound2', 'libatk-bridge2.0-0', 'libatk1.0-0', 'libatspi2.0-0', 'libc6',
  'libcairo2', 'libcups2', 'libdbus-1-3', 'libdrm2', 'libexpat1', 'libgbm1', 'libgcc-s1',
  'libglib2.0-0', 'libgtk-3-0', 'libnspr4', 'libnss3', 'libpango-1.0-0',
  'libstdc++6', 'libudev1', 'libx11-6', 'libxcb1', 'libxcomposite1',
  'libxdamage1', 'libxext6', 'libxfixes3', 'libxkbcommon0', 'libxrandr2',
];

async function copyDocumentation(root, portable) {
  for (const name of ['README.md', 'LICENSE', 'THIRD_PARTY_NOTICES.txt']) {
    try {
      await cp(path.join(root, name), path.join(portable, name));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

export async function packageLinux(root = project, runtime = path.join(root, 'node_modules/electron/dist')) {
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('FrogSketch Linux packaging requires an x86-64 Linux host.');
  }
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw new Error('Invalid package version.');
  const icon = path.join(root, 'assets/icon.png');
  for (const file of ['dist/desktop/main.cjs', 'dist/desktop/preload.cjs', 'dist/renderer/index.html']) {
    await access(path.join(root, file));
  }
  await access(path.join(runtime, 'electron'));
  await access(icon);
  const release = path.join(root, 'release');
  const packageName = 'frogsketch-' + version + '-linux-x64';
  const portable = path.join(release, packageName);
  await mkdir(release, { recursive: true });
  await rm(portable, { recursive: true, force: true });
  await cp(runtime, portable, { recursive: true, preserveTimestamps: true });
  await rename(path.join(portable, 'electron'), path.join(portable, 'frogsketch-bin'));
  await rm(path.join(portable, 'resources/default_app.asar'), { force: true });
  const source = path.join(portable, 'resources/app');
  await mkdir(source, { recursive: true });
  await cp(path.join(root, 'dist'), path.join(source, 'dist'), { recursive: true });
  await writeFile(path.join(source, 'package.json'), JSON.stringify({
    name: 'frogsketch',
    productName: 'FrogSketch',
    version,
    main: 'dist/desktop/main.cjs',
  }, null, 2) + '\n');
  await cp(icon, path.join(portable, 'icon.png'));
  await cp(icon, path.join(source, 'dist/desktop/icon.png'));
  for (const name of ['frogsketch', 'frogsketch.desktop', 'frogsketch.xml', 'install-user.sh']) {
    await cp(path.join(packaging, name), path.join(portable, name));
  }
  await chmod(path.join(portable, 'frogsketch'), 0o755);
  await chmod(path.join(portable, 'install-user.sh'), 0o755);
  await copyDocumentation(root, portable);
  const archive = path.join(release, packageName + '.tar.gz');
  await run('tar', ['-czf', archive, '-C', release, packageName]);

  const staging = await mkdtemp(path.join(release, '.deb-'));
  const deb = path.join(release, 'frogsketch_' + version + '_amd64.deb');
  try {
    for (const directory of ['DEBIAN', 'opt', 'usr/bin', 'usr/share/applications', 'usr/share/mime/packages', 'usr/share/icons/hicolor/512x512/apps']) {
      await mkdir(path.join(staging, directory), { recursive: true });
    }
    const installed = path.join(staging, 'opt/frogsketch');
    await cp(portable, installed, { recursive: true });
    await chmod(path.join(installed, 'chrome-sandbox'), 0o4755);
    await symlink('/opt/frogsketch/frogsketch', path.join(staging, 'usr/bin/frogsketch'));
    await cp(path.join(packaging, 'frogsketch.desktop'), path.join(staging, 'usr/share/applications/frogsketch.desktop'));
    await cp(path.join(packaging, 'frogsketch.xml'), path.join(staging, 'usr/share/mime/packages/frogsketch.xml'));
    await cp(icon, path.join(staging, 'usr/share/icons/hicolor/512x512/apps/frogsketch.png'));
    await writeFile(path.join(staging, 'DEBIAN/control'), [
      'Package: frogsketch',
      'Version: ' + version,
      'Section: graphics',
      'Priority: optional',
      'Architecture: amd64',
      'Maintainer: FrogSketch contributors',
      'Depends: ' + dependencies.join(', '),
      'Description: FrogSketch desktop drawing editor',
      ' Create and edit local drawings in Professional and Sketch modes.',
      '',
    ].join('\n'));
    await run('dpkg-deb', ['--root-owner-group', '-Zgzip', '-z6', '--build', staging, deb]);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return { portable, archive, deb };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(await packageLinux(process.argv[2], process.argv[3]), null, 2));
}

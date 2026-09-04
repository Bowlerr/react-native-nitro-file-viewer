import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const wrapperUrl = new URL(
  '../scripts/libreoffice/build-android-engine-with-colima-on-macos.sh',
  import.meta.url
);

test('isolated Colima wrapper enforces stopped and running storage floors', async () => {
  const source = await readFile(wrapperUrl, 'utf8');

  assert.match(
    source,
    /hard_floor_kib=\$\{NFV_COLIMA_HARD_FLOOR_KIB:-20971520\}/u
  );
  assert.match(
    source,
    /start_floor_kib=\$\{NFV_COLIMA_START_FLOOR_KIB:-22020096\}/u
  );
  assert.match(
    source,
    /internal_start_floor_kib=\$\{NFV_INTERNAL_DATA_START_FLOOR_KIB:-2097152\}/u
  );
  assert.match(source, /internal_data_volume=\/System\/Volumes\/Data/u);
  assert.match(source, /required_external_kib=\$hard_floor_kib/u);
  assert.match(source, /required_external_kib=\$start_floor_kib/u);
  assert.match(
    source,
    /NFV_MIN_FREE_GIB=\$\{NFV_MIN_FREE_GIB:-\$minimum_free_gib_from_hard_floor\}/u
  );

  const statusIndex = source.indexOf('profile_running=0');
  const internalFloorIndex = source.indexOf(
    'internal_available_kib < internal_start_floor_kib'
  );
  const startIndex = source.indexOf('colima start \\');
  const postStartFloorIndex = source.lastIndexOf(
    'external_available_kib=$(df -Pk'
  );
  assert.ok(statusIndex >= 0, 'profile state must be established');
  assert.ok(
    statusIndex < internalFloorIndex && internalFloorIndex < startIndex,
    'stopped-profile floors must run before Colima startup'
  );
  assert.ok(
    startIndex < postStartFloorIndex,
    'hard floor must be rechecked after startup'
  );
  assert.match(
    source.slice(postStartFloorIndex),
    /colima stop --profile "\$profile"/u,
    'a profile started by this invocation must stop after a floor breach'
  );
});

test('isolated Colima wrapper retains the approved resource ceiling contract', async () => {
  const source = await readFile(wrapperUrl, 'utf8');

  assert.match(source, /colima_cpus=\$\{NFV_COLIMA_CPUS:-6\}/u);
  assert.match(source, /colima_memory_gib=\$\{NFV_COLIMA_MEMORY_GIB:-12\}/u);
  assert.match(source, /colima_disk_gib=\$\{NFV_COLIMA_DISK_GIB:-220\}/u);
  assert.match(
    source,
    /colima_root_disk_gib=\$\{NFV_COLIMA_ROOT_DISK_GIB:-30\}/u
  );
  assert.match(source, /colima_cpus > 16/u);
  assert.match(source, /colima_memory_gib > 64/u);
  assert.match(source, /--mount "\$repository_root:w"/u);
  assert.match(source, /DOCKER_CONFIG="\$docker_config"/u);
});

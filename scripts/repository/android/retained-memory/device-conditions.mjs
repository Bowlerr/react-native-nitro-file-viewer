// Pure validation only; never queries or changes a device. Callers persist raw
// observations and register thresholds before collecting any memory samples.
export function parseDisplayConditions({power, windowPolicy}) {
  if (typeof power !== 'string' || typeof windowPolicy !== 'string' || power.length > 1024*1024 || windowPolicy.length > 1024*1024)
    throw Error('missing or oversized display observation');
  const states = [...power.matchAll(/^  mWakefulness=([A-Za-z]+)$/gmu)];
  const blocks = [...windowPolicy.matchAll(/^    KeyguardServiceDelegate\r?\n([\s\S]*?)(?=^    \S|(?![\s\S]))/gmu)];
  if(states.length!==1 || blocks.length!==1)throw Error('ambiguous display scope');
  const one = (pattern) => {const hits=[...blocks[0][1].matchAll(pattern)];if(hits.length!==1)throw Error('missing or ambiguous keyguard field');return hits[0][1];};
  const showing=one(/^      showing=(true|false)$/gmu);
  const restricted=one(/^      inputRestricted=(true|false)$/gmu);
  const monitorShowing=one(/^        mIsShowing=(true|false)$/gmu);
  const monitorRestricted=one(/^        mInputRestricted=(true|false)$/gmu);
  const screen=one(/^      screenState=(SCREEN_STATE_[A-Z_]+)$/gmu);
  const interactive=one(/^      interactiveState=(INTERACTIVE_STATE_[A-Z_]+)$/gmu);
  return {unlocked:String(showing==='false'&&restricted==='false'&&monitorShowing==='false'&&monitorRestricted==='false'),
    interactive:String(states[0][1]==='Awake'&&screen==='SCREEN_STATE_ON'&&interactive==='INTERACTIVE_STATE_AWAKE')};
}
export function validateDeviceConditions(raw, policy) {
  const fail = message => { throw new Error(message); };
  if (!raw || !policy || policy.model !== 'Pixel 7a' || policy.sdk !== 36 ||
      !Number.isInteger(policy.minimumBatteryPercent) || policy.minimumBatteryPercent < 20 || policy.minimumBatteryPercent > 100 ||
      !Number.isInteger(policy.maximumBatteryTemperatureTenthsC) || policy.maximumBatteryTemperatureTenthsC < 200 || policy.maximumBatteryTemperatureTenthsC > 450 ||
      !Number.isInteger(policy.maximumThermalStatus) || policy.maximumThermalStatus < 0 || policy.maximumThermalStatus > 1 ||
      !Number.isInteger(policy.minimumUptimeSeconds) || policy.minimumUptimeSeconds < 0 ||
      typeof policy.expectedFingerprint !== 'string' || !policy.expectedFingerprint.trim()) fail('invalid preregistered device policy');
  const text = key => {
    if (typeof raw[key] !== 'string' || raw[key].length > 1024 * 1024) fail('missing or oversized device observation');
    return raw[key].trim();
  };
  if (text('model') !== policy.model || text('sdk') !== String(policy.sdk) || text('fingerprint') !== policy.expectedFingerprint) fail('device build identity differs');
  const bootId = text('bootId');
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(bootId)) fail('invalid boot identity');
  const uptime = /^(\d+(?:\.\d+)?)\s+\d+(?:\.\d+)?$/u.exec(text('uptime'));
  if (!uptime || !Number.isFinite(Number(uptime[1])) || Number(uptime[1]) < policy.minimumUptimeSeconds) fail('uptime condition unmet');
  const number = (source, label) => {
    const hits = [...source.matchAll(new RegExp('^\\s*' + label + ': ([0-9]+)\\s*$', 'gmu'))];
    if (hits.length !== 1 || !Number.isSafeInteger(Number(hits[0][1]))) fail('missing or ambiguous ' + label);
    return Number(hits[0][1]);
  };
  const battery = text('battery');
  const level = number(battery, 'level');
  const scale = number(battery, 'scale');
  const temperature = number(battery, 'temperature');
  if (scale !== 100 || level > 100 || level < policy.minimumBatteryPercent || temperature > policy.maximumBatteryTemperatureTenthsC) fail('battery condition unmet');
  const thermalStatus = number(text('thermal'), 'Thermal Status');
  if (thermalStatus > policy.maximumThermalStatus) fail('thermal condition unmet');
  // These explicit observations are obtained with dedicated lock/display APIs
  // by the runner; no inference from a connected USB transport is accepted.
  if (text('unlocked') !== 'true' || text('interactive') !== 'true') fail('device is locked or noninteractive');
  if (text('airplaneMode') !== '1') fail('offline airplane-mode condition unmet');
  if (text('wifiSetting') !== '0') fail('WiFi-off setting condition unmet');
  return {model:policy.model,sdk:policy.sdk,fingerprint:policy.expectedFingerprint,bootId,
    uptimeSeconds:Number(uptime[1]),batteryPercent:level,batteryTemperatureTenthsC:temperature,
    thermalStatus,unlocked:true,interactive:true,airplaneMode:true,wifiSettingOff:true,
    claim:'POINT_IN_TIME_DEVICE_CONDITIONS_ONLY',releaseAcceptance:false};
}

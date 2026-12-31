import { useDevice } from '../lib/device-context';
import { useI18n } from '../lib/i18n';

/** Device picker (Tidal Ink shell): compact topbar select, same behaviour. */
export default function DeviceSelector() {
  const { selectedDevice, connectedDevices, setSelectedDevice, clearDevices } = useDevice();
  const { t } = useI18n();

  if (connectedDevices.length <= 1) return null;

  return (
    <select
      value={selectedDevice?.id || ''}
      onChange={(e) => {
        if (!e.target.value) {
          clearDevices();
          return;
        }
        const device = connectedDevices.find((d) => d.id === e.target.value);
        if (device) setSelectedDevice(device);
      }}
      className="input h-8 w-auto max-w-[11rem] text-xs"
      aria-label={t('deviceSelector.label', 'Select device')}
    >
      <option value="">{t('deviceSelector.allDevices', 'All Devices')}</option>
      {connectedDevices.map((device) => (
        <option key={device.id} value={device.id}>
          {device.name}
        </option>
      ))}
    </select>
  );
}

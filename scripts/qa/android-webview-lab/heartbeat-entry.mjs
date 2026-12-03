import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { DeviceHeartbeat } from './components/live/device-heartbeat';

const root = document.getElementById('tablet');
if (!root) throw new Error('Missing fixture tablet');
createRoot(root).render(createElement(DeviceHeartbeat, { screen: 'console' }));

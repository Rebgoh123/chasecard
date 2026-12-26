import { chooseSheet as choose, prepareGoogle as prepare } from 'sheet-connect';

export { preparePicker } from 'sheet-connect';
export const prepareGoogle = (config, onToken, onError) => prepare(config, onToken, onError, { unavailable: 'Google Sheet connection is unavailable on this website. You can still track cards on this device.' });
export const chooseSheet = (config, token, title = 'Choose your ChaseCard Sheet') => choose(config, token, title);

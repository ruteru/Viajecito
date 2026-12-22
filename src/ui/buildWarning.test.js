import { Alert } from 'react-native';
import { showBuildWarning, _resetBuildWarningsForTests } from './buildWarning';
import { es } from './strings';

describe('build warning shown to the user whose build was refused', () => {
  beforeEach(() => {
    _resetBuildWarningsForTests();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('says the app is unverified and possibly malicious', () => {
    expect(showBuildWarning({ kind: 'UNVERIFIED_APP' }, 1000)).toBe(true);
    const [title, body] = Alert.alert.mock.calls[0];
    expect(title).toBe(es.buildWarning.UNVERIFIED_APP.title);
    expect(body).toContain(
      'Tienes una app no verificada, podría ser una versión maliciosa no autorizada',
    );
  });

  it('does not repeat within ten minutes, and ignores unknown kinds', () => {
    expect(showBuildWarning({ kind: 'UNVERIFIED_APP' }, 0)).toBe(true);
    expect(showBuildWarning({ kind: 'UNVERIFIED_APP' }, 5 * 60 * 1000)).toBe(false);
    expect(showBuildWarning({ kind: 'UNVERIFIED_APP' }, 11 * 60 * 1000)).toBe(true);
    expect(showBuildWarning({ kind: 'NONE' }, 0)).toBe(false);
    expect(Alert.alert).toHaveBeenCalledTimes(2);
  });
});

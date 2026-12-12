import { AppConfigService } from './app-config.service';

// isDevMode() reads the global ngDevMode flag: false makes the service act as in a production build.
declare let ngDevMode: unknown;

describe('AppConfigService', () => {
  const ids = { userPoolId: 'eu-central-1_abc', userPoolClientId: 'client-1' };
  const savedDevMode = ngDevMode;
  let service: AppConfigService;

  beforeEach(() => {
    service = new AppConfigService();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    ngDevMode = savedDevMode;
  });

  function serve(status: number, body: unknown = {}): void {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: status < 400, status, json: async () => body })),
    );
  }

  it('reads the Cognito ids from config.json', async () => {
    serve(200, { cognito: ids });

    await service.load();

    expect(fetch).toHaveBeenCalledWith('/config.json');
    expect(service.cognito).toEqual(ids);
  });

  it('fails with the HTTP status when config.json is missing', async () => {
    serve(404);

    await expect(service.load()).rejects.toThrow('config.json could not be loaded (HTTP 404).');
    expect(service.cognito).toBeNull();
  });

  it('accepts a config without Cognito in development', async () => {
    serve(200, { cognito: null });

    await service.load();

    expect(service.cognito).toBeNull();
  });

  it.each([
    { cognito: null },
    { cognito: { userPoolId: 'eu-central-1_abc', userPoolClientId: '' } },
  ])('refuses a config without Cognito ids in production (%j)', async (config) => {
    ngDevMode = false;
    serve(200, config);

    await expect(service.load()).rejects.toThrow('config.json has no Cognito ids.');
  });
});

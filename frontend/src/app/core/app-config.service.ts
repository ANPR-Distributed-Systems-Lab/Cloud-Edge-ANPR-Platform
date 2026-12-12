import { Injectable, isDevMode } from '@angular/core';

export interface CognitoConfig {
  userPoolId: string;
  userPoolClientId: string;
}

export interface AppConfig {
  cognito: CognitoConfig | null;
}

@Injectable({ providedIn: 'root' })
export class AppConfigService {
  private config: AppConfig = { cognito: null };

  get cognito(): CognitoConfig | null {
    return this.config.cognito;
  }

  async load(): Promise<void> {
    const response = await fetch('/config.json');
    if (!response.ok) {
      throw new Error(`config.json could not be loaded (HTTP ${response.status}).`);
    }

    const config: AppConfig = await response.json();
    const complete = config.cognito?.userPoolId && config.cognito?.userPoolClientId;
    if (!isDevMode() && !complete) {
      throw new Error('config.json has no Cognito ids.');
    }

    this.config = config;
  }
}

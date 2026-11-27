const workerNames = { staging: 'iron-house-gym-staging', production: 'iron-house-gym' };

export function releaseTarget(config, name) {
  if (!Object.hasOwn(workerNames, name)) throw new Error('Indica --target staging oppure --target production.');
  const target = config.env?.[name];
  if (target?.name !== workerNames[name] || config.main !== 'deployment/cloudflare/worker.ts' || target.vars?.AUTH_MODE !== 'standalone') {
    throw new Error('Controlla il nome del Worker, l’entry point e AUTH_MODE per il target selezionato.');
  }
  const getDatabase = scope => scope?.d1_databases?.find(binding => binding.binding === 'DB');
  const database = getDatabase(target);
  const id = database?.database_id?.toLowerCase();
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) || id.startsWith('00000000-0000-')) {
    throw new Error(`Configura l’ID D1 reale del binding DB in env.${name}.`);
  }
  const other = config.env[name === 'production' ? 'staging' : 'production'];
  if ([config, other].some(scope => getDatabase(scope)?.database_id?.toLowerCase() === id)) {
    throw new Error('Locale, staging e produzione devono usare database distinti.');
  }
  return { target, other, database };
}

export function checkReleaseOrigin(target, other) {
  const url = URL.parse(target.vars.PUBLIC_APP_URL);
  if (!url || url.protocol !== 'https:' || url.origin !== target.vars.PUBLIC_APP_URL.replace(/\/$/, '') ||
      url.hostname === 'localhost' || url.hostname.endsWith('.test') || url.hostname.endsWith('.invalid') ||
      url.hostname === 'example.com' || url.hostname.endsWith('.example.com')) {
    throw new Error('Configura PUBLIC_APP_URL con l’origine HTTPS reale del Worker, senza percorso.');
  }
  if (url.hostname.endsWith('.workers.dev') && !url.hostname.startsWith(target.name + '.')) {
    throw new Error('Il sottodominio workers.dev deve corrispondere al Worker selezionato.');
  }
  if (URL.parse(other?.vars?.PUBLIC_APP_URL)?.origin === url.origin) {
    throw new Error('Staging e produzione devono avere origini distinte.');
  }
  if (!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(target.vars.GOOGLE_CLIENT_ID ?? '')) {
    throw new Error('Configura un Client ID OAuth web Google nel target selezionato.');
  }
}

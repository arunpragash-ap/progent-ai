import {createApp} from './app.mjs'
import {createAwsAdapters,createAwsModelProviders,createAwsSpeechProvider} from './aws.mjs'
import {loadConfig} from './config.mjs'
import {createLocalAdapters} from './local.mjs'
import {createNvidiaExtractor} from './nvidia.mjs'

export async function createRuntime({env = process.env, clients} = {}) {
  const storageProvider = env.ROUNDS_STORAGE_PROVIDER ?? env.STORAGE_PROVIDER ?? 'local'
  if (!['local', 'aws'].includes(storageProvider)) throw new Error('STORAGE_PROVIDER must be local or aws.')

  const config = loadConfig(env)
  if (storageProvider === 'aws' && !env.ATTACHMENT_BUCKET) throw new Error('ATTACHMENT_BUCKET is required for AWS storage.')
  const adapters = storageProvider === 'aws'
    ? await createAwsAdapters({config,env,clients})
    : createLocalAdapters({dataDir:env.DATA_DIR || '.local-data'})
  const providers = {...adapters.providers, extractReport:createNvidiaExtractor(env)}
  if (storageProvider === 'local' && config.speechProvider === 'aws-transcribe') {
    Object.assign(providers, await createAwsSpeechProvider(env, clients?.transcribe))
  }
  if (storageProvider === 'local' && config.aiProvider === 'bedrock') {
    Object.assign(providers, await createAwsModelProviders(env, clients?.bedrock))
  }
  return createApp({store:adapters.store, providers, config})
}

export function createApiLimiter({requestsPerSecond, burst, now = () => performance.now()}) {
  if (!Number.isSafeInteger(requestsPerSecond) || requestsPerSecond <= 0 ||
      !Number.isSafeInteger(burst) || burst <= 0) {
    throw new Error('API_RATE_LIMIT and API_BURST_LIMIT must be positive integers.')
  }
  let tokens = burst
  let last = now()
  return () => {
    const time = now()
    tokens = Math.min(burst, tokens + Math.max(0, time - last) * requestsPerSecond / 1000)
    last = time
    if (tokens < 1) return false
    tokens -= 1
    return true
  }
}

// External desktop and Docker tools need OS settings, not the model or session context.
export function externalToolEnv(source:NodeJS.ProcessEnv=process.env) {
  const env={...source}
  for(const name of Object.keys(env)){
    if(/^(?:BREEDER_|DEEPSEEK_API_KEY$|OPENAI_API_KEY$)/i.test(name)) delete env[name]
  }
  return env
}

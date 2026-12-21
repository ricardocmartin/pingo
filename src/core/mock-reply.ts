/** Resposta determinística e exclusivamente local. Não executa nenhuma ação. */
export function mockReply(message: string): string {
  const normalized = message.toLocaleLowerCase('pt-BR').trim()
  if (!normalized) return 'Pode me contar o que você precisa?'
  if (/lemb(r|rete)|agend|marcar/.test(normalized)) {
    return 'Quero muito aprender a fazer isso! Por enquanto não consigo agendar tarefas de verdade.'
  }
  if (/clima|tempo|chover|cotação|ibovespa/.test(normalized)) {
    return 'Ainda não tenho acesso a dados atualizados. Essa habilidade está no meu plano de evolução.'
  }
  if (/^(oi|olá|ola|bom dia|boa tarde|boa noite)[!\s,.?]*$/.test(normalized)) {
    return 'Oi! Que bom ter você por aqui. Como posso ajudar?'
  }
  if (/arquivo|memória|cpu|disco|computador/.test(normalized)) {
    return 'Ainda não tenho acesso ao seu computador nem aos seus arquivos. Tudo isso chegará com as ferramentas locais.'
  }
  return 'Entendi! Ainda estou no modo de demonstração, sem IA. Logo vou aprender a conversar de verdade.'
}

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mockReply } from '../src/core/mock-reply.ts'

test('saudação estática', () => {
  assert.match(mockReply('Olá!'), /Oi!/)
})
test('não finge agendar tarefa', () => {
  assert.match(mockReply('Me lembre amanhã'), /não consigo agendar/)
})
test('não inventa informação externa', () => {
  assert.match(mockReply('Vai chover hoje?'), /não tenho acesso/)
})
test('não finge acessar dados locais', () => {
  assert.match(mockReply('Quanto espaço tenho em disco?'), /não tenho acesso/)
})
test('deixa explícito o modo de demonstração', () => {
  assert.match(mockReply('Qual é a receita?'), /sem IA/)
})

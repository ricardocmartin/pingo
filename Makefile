.DEFAULT_GOAL := help

.PHONY: help install setup-voice dev dev-web start build test typecheck check clean

help: ## Mostra os comandos disponíveis
	@echo "Pingo — comandos disponíveis:"
	@echo ""
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Instala dependências reproduzíveis (npm ci)
	npm ci

setup-voice: ## Prepara o ambiente Python local do Kokoro-82M via uv
	uv sync --native-tls --no-install-project

dev: ## Inicia Vite em loopback + Electron (desenvolvimento)
	npm run dev

dev-web: ## Inicia apenas o renderer no navegador (sem Electron)
	npm run dev:web

build: ## Verifica tipos e gera o build do renderer em dist/
	npm run build

start: build ## Gera o build e abre o app Electron nativo
	npm start

test: ## Executa os testes unitários
	npm test

typecheck: ## Verifica os tipos Vue/TypeScript
	npm run typecheck

check: ## Executa testes, verificação de tipos e build
	npm run check

clean: ## Remove artefatos gerados (dist/)
	rm -rf dist

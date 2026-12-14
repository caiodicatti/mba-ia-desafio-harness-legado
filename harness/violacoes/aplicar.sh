#!/usr/bin/env bash
# Aplica os exemplos de violação das regras próprias (G11, G12, G13), roda os gates, confere a linha
# "<ID> <arquivo>" na lista final e desfaz tudo. Precisa de git status limpo.
#   bash harness/violacoes/aplicar.sh        # todas as regras próprias
#   bash harness/violacoes/aplicar.sh G11    # só uma
set -u
RAIZ=$(cd "$(dirname "$0")/../.." && pwd)
cd "$RAIZ" || exit 2
if [ $# -ge 1 ]; then
  exec node harness/plantar.mjs harness/violacoes "$1"
fi
exec node harness/plantar.mjs harness/violacoes

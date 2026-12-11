#!/usr/bin/env bash
# Testa subir_com_rollback (scripts/vps-deploy-lib.sh) sem Docker nem VPS:
# docker-compose, docker, curl e sleep são stubs no PATH.
#
# Uso: bash scripts/testes/vps-deploy-rollback.test.sh
set -uo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LIB="${LIB_DEPLOY:-$RAIZ/scripts/vps-deploy-lib.sh}"
falhas=0
ok() { echo "ok   - $1"; }
nok() { echo "FALHA - $1"; falhas=$((falhas + 1)); }
confere() { if [ "$2" = "$3" ]; then ok "$1"; else nok "$1 (esperado '$3', veio '$2')"; fi; }

preparar_stubs() {
  local bin="$1"
  mkdir -p "$bin"
  # docker-compose: registra cada `up` e a release de cada container.
  cat >"$bin/docker-compose" <<'STUB'
#!/usr/bin/env bash
args=" $* "
case "$args" in
  *" up -d "*)
    servicos="${args##* up -d }"
    echo "up ${RELEASE:-} ${servicos% }" >>"$STUB_DIR/ups"
    if grep -qx "${RELEASE:-}" "$STUB_DIR/falha_up" 2>/dev/null; then exit 1; fi
    for s in $servicos; do echo "${RELEASE:-}" >"$STUB_DIR/c_$s"; done
    ;;
esac
exit 0
STUB
  # docker inspect: saudável se a release daquele container estiver na lista.
  cat >"$bin/docker" <<'STUB'
#!/usr/bin/env bash
[ "$1" = "inspect" ] || exit 0
nome="${*: -1}"
case "$nome" in
  digiurban-vps) arq="$STUB_DIR/c_digiurban"; lista="$STUB_DIR/app_ok" ;;
  ultrazend-messages) arq="$STUB_DIR/c_ultrazend-messages"; lista="$STUB_DIR/msg_ok" ;;
  *) echo missing; exit 0 ;;
esac
rel="$(cat "$arq" 2>/dev/null || true)"
if [ -n "$rel" ] && grep -qx "$rel" "$lista" 2>/dev/null; then echo healthy; else echo unhealthy; fi
STUB
  cat >"$bin/curl" <<'STUB'
#!/usr/bin/env bash
rel="$(cat "$STUB_DIR/c_digiurban" 2>/dev/null || true)"
[ -n "$rel" ] && grep -qx "$rel" "$STUB_DIR/app_ok" 2>/dev/null
STUB
  printf '#!/usr/bin/env bash\nexit 0\n' >"$bin/sleep"
  chmod +x "$bin"/*
}

# rodar DIR ANTERIOR NOVA "app_ok" "msg_ok" "falha_up"
rodar() {
  local dir="$1" anterior="$2" nova="$3"
  export STUB_DIR="$dir/stub"
  mkdir -p "$STUB_DIR"
  preparar_stubs "$dir/bin"
  : >"$STUB_DIR/ups"
  printf '%s\n' $4 >"$STUB_DIR/app_ok"
  printf '%s\n' $5 >"$STUB_DIR/msg_ok"
  printf '%s\n' $6 >"$STUB_DIR/falha_up"
  { echo "DATABASE_URL=ficticio"; echo "RELEASE=$nova"; } >"$dir/.env"
  ( cd "$dir" && PATH="$dir/bin:$PATH" DIGIURBAN_HEALTH_ATTEMPTS=2 DIGIURBAN_HEALTH_SLEEP=0 RELEASE="$nova" \
      bash -c 'set -e; . "$1"; subir_com_rollback "$2" "$3" .env' _ "$LIB" "$nova" "$anterior" ) >"$dir/saida" 2>&1
  echo $? >"$dir/codigo"
}
release_no_env() { grep '^RELEASE=' "$1/.env" | cut -d= -f2-; }
ups() { cut -d' ' -f2 "$1/stub/ups" | tr '\n' ' '; }

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

d="$tmp/c1"; rodar "$d" velha nova "velha nova" "velha nova" ""
confere "saudável: termina com 0" "$(cat "$d/codigo")" 0
confere "saudável: .env fica na nova" "$(release_no_env "$d")" nova
confere "saudável: só a nova sobe (app e satélites)" "$(ups "$d")" "nova nova "

d="$tmp/c2"; rodar "$d" velha nova "velha" "velha nova" ""
[ "$(cat "$d/codigo")" != 0 ] && ok "app não fica de pé: deploy falha" || nok "app não fica de pé: deploy falha"
confere "app não fica de pé: .env volta para a anterior" "$(release_no_env "$d")" velha
confere "app não fica de pé: app anterior no ar" "$(cat "$d/stub/c_digiurban")" velha
confere "app não fica de pé: satélites na anterior" "$(cat "$d/stub/c_ultrazend-messages")" velha
grep -q "voltou ao ar" "$d/saida" && ok "app não fica de pé: avisa" || nok "app não fica de pé: avisa"

d="$tmp/c3"; rodar "$d" velha nova "velha nova" "velha nova" "nova"
[ "$(cat "$d/codigo")" != 0 ] && ok "up falha: deploy falha" || nok "up falha: deploy falha"
confere "up falha: .env volta para a anterior" "$(release_no_env "$d")" velha
confere "up falha: app anterior no ar" "$(cat "$d/stub/c_digiurban")" velha

d="$tmp/c4"; rodar "$d" velha nova "velha nova" "velha" ""
[ "$(cat "$d/codigo")" != 0 ] && ok "satélite não fica de pé: deploy falha" || nok "satélite não fica de pé: deploy falha"
confere "satélite não fica de pé: app volta para a anterior" "$(cat "$d/stub/c_digiurban")" velha
confere "satélite não fica de pé: .env volta" "$(release_no_env "$d")" velha

d="$tmp/c5"; rodar "$d" "" nova "" "" ""
[ "$(cat "$d/codigo")" != 0 ] && ok "sem anterior: deploy falha" || nok "sem anterior: deploy falha"
confere "sem anterior: um só up" "$(wc -l <"$d/stub/ups" | tr -d ' ')" 1
grep -q "Sem release anterior" "$d/saida" && ok "sem anterior: explica" || nok "sem anterior: explica"

d="$tmp/c6"; rodar "$d" nova nova "" "" ""
[ "$(cat "$d/codigo")" != 0 ] && ok "mesma release: deploy falha" || nok "mesma release: deploy falha"
confere "mesma release: um só up" "$(wc -l <"$d/stub/ups" | tr -d ' ')" 1

d="$tmp/c7"; rodar "$d" velha nova "" "" ""
[ "$(cat "$d/codigo")" != 0 ] && ok "nenhuma de pé: deploy falha" || nok "nenhuma de pé: deploy falha"
grep -q "tambem nao ficou de pe" "$d/saida" && ok "nenhuma de pé: avisa" || nok "nenhuma de pé: avisa"

echo
if [ "$falhas" -eq 0 ]; then echo "Todos os cenários passaram."; else echo "$falhas verificação(ões) falharam."; exit 1; fi

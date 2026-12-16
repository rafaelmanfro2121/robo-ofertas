# Robô de Ofertas

Página: https://rafaelmanfro2121.github.io/robo-ofertas/

O robô pesquisa produtos para cada app (`apps.json`) e coloca em `fila/<app>.json`.
Na página, para cada app: **Copiar e abrir o Gerador** → no Mercado Livre, **Gerar** e **Copiar todos** → **Colar links** → **Enviar ao robô**.

O envio abre um aviso no GitHub (`links: <app>`). O workflow `receber-links.yml` confere se cada `meli.la` abre exatamente o produto certo (o primeiro cartão da página) e move os aprovados para `aprovados/<app>.json`, de onde o robô de cada app publica.

Nenhuma senha ou token fica na página: o envio é um aviso que a própria pessoa confirma no GitHub.

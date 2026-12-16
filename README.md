# Robô de Ofertas

Página: https://rafaelmanfro2121.github.io/robo-ofertas/

O robô pesquisa produtos para cada app (`apps.json`) e coloca em `fila/<app>.json`.
Na página, para cada app: **Copiar e abrir o Gerador** → no Mercado Livre, **Gerar** e **Copiar todos** → **Colar links** → **Enviar ao robô**.

O envio abre um aviso no GitHub (`links: <app>`) só com os códigos curtos dos `meli.la`, em qualquer ordem e sem limite de quantidade (acima de 600, a página divide em mais de um aviso). O workflow `receber-links.yml` abre cada link, lê o primeiro cartão da página (o produto do link), confere que ele está na fila daquele app e move os aprovados para `aprovados/<app>.json`, de onde o robô de cada app publica.

Nenhuma senha ou token fica na página: o envio é um aviso que a própria pessoa confirma no GitHub.

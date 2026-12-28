# beleglint server with Docker Compose

An app that checks and creates invoices without having beleglint installed: it sends them to the
[beleglint server](https://beleglint.com/docs/server), which runs in a container next to it. The app here is written for Node.js and has no
dependencies. In PHP, Python, Java or any other language, the requests are the same.

```sh
docker compose up
```

The first start builds the image of the server from GitHub, which takes a few minutes. Then, in a second terminal:

```sh
# Check and read a received invoice, XML or ZUGFeRD PDF. Outside of this repository, use a file of your own
curl --data-binary @../../apps/docs/public/samples/broken.xml http://127.0.0.1:3000/incoming

# Create an invoice from an order, as ZUGFeRD PDF
curl -o invoice.pdf http://127.0.0.1:3000/orders/1001/invoice.pdf
```

- [`compose.yml`](compose.yml) starts both. The server has no login, so only the app can reach it. It has a memory limit and is restarted if it ends.
- [`src/beleglint.ts`](src/beleglint.ts) sends the requests and turns errors of the server into exceptions.
- [`src/app.ts`](src/app.ts) is the app.

`docker compose down` stops both. If port 3000 is taken, use `APP_PORT=3001 docker compose up`.

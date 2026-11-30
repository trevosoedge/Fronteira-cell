# Fronteira Cell — pacote para deploy no Netlify

## Publicar pelo painel Netlify (com funções e salvamento)

1. Extraia este ZIP no computador.
2. Envie a pasta extraída para um repositório GitHub.
3. No Netlify, escolha **Add new project → Import an existing project** e conecte esse repositório.
4. Confirme as configurações detectadas pelo `netlify.toml` e clique em **Deploy**. Não use apenas o Netlify Drop: ele não publica a função de API nem ativa o salvamento.
5. Depois que o deploy terminar, abra o endereço publicado usando o link de acesso abaixo.

## Link de acesso

Após publicar, use este formato (substitua `SEU-SITE` pelo subdomínio criado no Netlify):

```
https://SEU-SITE.netlify.app/#acesso=bd5cddf38b4df1bf32b0df939f13b1d571fbd0f2638ba093
```

Guarde esse link: qualquer pessoa que o possuir poderá acessar e alterar os registros do painel. Não publique o link em local aberto.

## O que está incluído

Painel Fronteira Cell, logo, função Netlify e armazenamento Netlify Blobs para ordens e fotos. A primeira publicação começa com banco de dados vazio. Reimplantar no mesmo projeto Netlify mantém os dados já salvos.

## Alternativa pelo terminal

Com Node.js 22 ou superior, dentro da pasta extraída execute:

```sh
npm ci
npx netlify-cli deploy --prod
```

Siga a autenticação e selecione/crie o site no Netlify.

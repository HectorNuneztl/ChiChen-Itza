// Configuración de Webpack: junta JS, CSS e imágenes de public/ y deja todo minificado en dist/.
import { fileURLToPath } from 'node:url';
import webpack from 'webpack';
import HtmlWebpackPlugin from 'html-webpack-plugin';
import MiniCssExtractPlugin from 'mini-css-extract-plugin';
import CssMinimizerPlugin from 'css-minimizer-webpack-plugin';
import TerserPlugin from 'terser-webpack-plugin';
import ImageMinimizerPlugin from 'image-minimizer-webpack-plugin';

const ruta = r => fileURLToPath(new URL(r, import.meta.url));

// cada página html con el entry que le toca
const paginas = [
  ['index.html', 'inicio'], ['unirse.html', 'unirse'], ['recorrido.html', 'recorrido'], ['estadisticas.html', 'estadisticas'],
  ...['avatares', 'participantes', 'recorridos', 'regiones', 'servidores', 'zonas'].map(p => [`admin/${p}.html`, 'admin'])
];

// quita los <link> de css y los <script> viejos porque Webpack inyecta los suyos
const quitarEtiquetas = html => html
  .replace(/^\s*<link rel="stylesheet"[^>]*>\n/gm, '')
  .replace(/^\s*<script src="[^"]*" defer><\/script>\n/gm, '');

export default (env = {}, argv = {}) => {
  // en modo desarrollo no se minifica (sirve para comparar)
  const produccion = argv.mode !== 'development';
  return {
    mode: produccion ? 'production' : 'development',
    devtool: produccion ? false : 'source-map',
    entry: Object.fromEntries(['inicio', 'unirse', 'recorrido', 'estadisticas', 'admin'].map(e => [e, ruta(`./front/${e}.js`)])),
    output: {
      path: ruta('./dist'),
      // el hash en el nombre deja cachear por un año sin miedo
      filename: 'assets/[name].[contenthash:8].js',
      assetModuleFilename: 'assets/img/[name].[contenthash:8][ext]',
      publicPath: '/',
      clean: true
    },
    module: {
      rules: [
        // css: se lee con css-loader y se saca a un archivo aparte
        { test: /\.css$/, use: [MiniCssExtractPlugin.loader, 'css-loader'] },
        // imágenes: si pesan menos de 4 KB van inline como data URI, si no como archivo
        { test: /\.(svg|png|jpe?g|webp)$/, type: 'asset', parser: { dataUrlCondition: { maxSize: 4 * 1024 } } },
        // html: solo resuelve <img src> y el favicon
        {
          test: /\.html$/, loader: 'html-loader',
          options: {
            preprocessor: quitarEtiquetas,
            minimize: produccion,
            sources: { list: [{ tag: 'img', attribute: 'src', type: 'src' },
              { tag: 'link', attribute: 'href', type: 'src', filter: (t, a, attrs) => attrs.some(x => x.name === 'rel' && x.value === 'icon') }] }
          }
        }
      ]
    },
    plugins: [
      // $ y io quedan disponibles sin variables globales
      new webpack.ProvidePlugin({ $: 'jquery', io: ['socket.io-client', 'io'] }),
      new MiniCssExtractPlugin({ filename: 'assets/[name].[contenthash:8].css' }),
      ...paginas.map(([archivo, entrada]) => new HtmlWebpackPlugin({
        template: ruta('./public/' + archivo), filename: archivo, chunks: [entrada], scriptLoading: 'defer', inject: 'head'
      }))
    ],
    optimization: {
      minimize: produccion,
      minimizer: [
        new TerserPlugin({ extractComments: false }),
        new CssMinimizerPlugin(),
        // svgo le quita a los svg lo que sobra
        new ImageMinimizerPlugin({ minimizer: { implementation: ImageMinimizerPlugin.svgoMinify } })
      ],
      // librerías en chunks aparte: jquery lo usan todas, socket.io solo el visor
      splitChunks: {
        chunks: 'all',
        cacheGroups: {
          jquery: { test: /node_modules[\\/]jquery/, name: 'jquery', priority: 20 },
          socketio: { test: /node_modules[\\/](socket\.io|engine\.io|@socket\.io)/, name: 'socketio', priority: 20 },
          // todo el css en un solo archivo
          estilos: { type: 'css/mini-extract', name: 'estilos', enforce: true }
        }
      }
    },
    performance: { hints: false }
  };
};

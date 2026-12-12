three.js r160 (MIT licence, https://github.com/mrdoob/three.js).
All three files are byte-identical to the npm package three@0.160.0:
  three.module.min.js            = build/three.module.min.js
  loaders/GLTFLoader.js          = examples/jsm/loaders/GLTFLoader.js
  utils/BufferGeometryUtils.js   = examples/jsm/utils/BufferGeometryUtils.js
The pages load them through an import map with SHA-384 integrity values (index.html and contacts.html).
When a file here changes, recompute its integrity value in both import maps, in the matching modulepreload link of index.html (Chrome enforces that value for preloaded modules), and move the pinned commit in the Readymag loaders.

const byId = (id) => document.getElementById(id)
const state = { products: {} }

function show(message, error = false) {
  byId('banner').textContent = message
  byId('banner').style.borderColor = error ? '#804a45' : ''
  byId('banner').style.color = error ? '#f1a59b' : ''
}

function render(snapshot) {
  state.products = Object.fromEntries(snapshot.products.map((product) => [product.product, product]))
  for (const product of ['desktop', 'obs']) {
    const item = state.products[product]
    byId(`${product}-status`).textContent = item.installed ? 'Installed' : 'Not installed'
    byId(`${product}-status`).classList.toggle('missing', !item.installed)
    byId(`${product}-version`).textContent = item.installed ? `Version ${item.version} · ${item.size.toLocaleString()} bytes` : 'No local installation found.'
    document.querySelector(`[data-launch="${product}"]`).disabled = !item.installed
  }
  byId('install-root').textContent = `Install location: ${snapshot.installRoot}`
}

async function refresh() {
  try { render(await window.ohm.snapshot()); show('Ready. Packages are downloaded from official GitHub Linux releases and verified before installation.') }
  catch (error) { show(error.message || String(error), true) }
}

for (const button of document.querySelectorAll('[data-install]')) {
  button.addEventListener('click', async () => {
    const product = button.dataset.install
    button.disabled = true
    try {
      const result = await window.ohm.install(product)
      render(await window.ohm.snapshot())
      show(`${product === 'obs' ? 'OBS' : 'OverHead'} ${result.version} installed and verified.`)
    } catch (error) { show(error.message || String(error), true) }
    finally { button.disabled = false }
  })
}

for (const button of document.querySelectorAll('[data-launch]')) {
  button.addEventListener('click', async () => {
    try { await window.ohm.launch(button.dataset.launch); show('Application launched.') }
    catch (error) { show(error.message || String(error), true) }
  })
}

for (const button of document.querySelectorAll('[data-release]')) {
  button.addEventListener('click', async () => {
    try { await window.ohm.openRelease(button.dataset.release) }
    catch (error) { show(error.message || String(error), true) }
  })
}

window.ohm.onProgress(({ message, percent }) => {
  byId('progress').textContent = message
  byId('progress-bar').value = percent
})
refresh().then(async () => {
  if (await window.ohm.intent() === 'obs') document.querySelector('[data-install="obs"]').click()
})

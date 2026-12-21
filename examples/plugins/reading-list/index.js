export default {
  activate(ctx) {
    const filename = 'pages.json'
    async function pages() {
      const exists = await ctx.data.exists(filename)
      if (!exists.ok) throw Error(exists.error)
      if (!exists.data) return []
      const result = await ctx.data.readJSON(filename)
      if (!result.ok) throw Error(result.error)
      return result.data
    }

    ctx.provide({ pages })
    ctx.command('Save to reading list', async () => {
      const page = ctx.page.current()
      if (!/^https?:\/\//.test(page.url)) return 'Open a web page first'
      const list = await pages()
      if (list.some(item => item.url === page.url)) return 'Already on your reading list'
      const result = await ctx.data.writeJSON(filename, [...list, page])
      if (!result.ok) throw Error(result.error)
      return 'Saved to reading list'
    })
  },
}

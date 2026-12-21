export default {
  activate(ctx) {
    const order = ctx.settings({
      key: 'order',
      title: 'Page to open',
      options: ['Newest', 'Oldest'],
      default: 'Newest',
    })

    ctx.command('Open saved page', async () => {
      const list = await ctx.services['reading-list'].pages()
      if (!list.length) return 'Your reading list is empty'
      const page = list.at(order === 'Oldest' ? 0 : -1)
      if (!/^https?:\/\//.test(page.url)) return 'Invalid saved URL'
      ctx.navigate(page.url)
    })
  },
}

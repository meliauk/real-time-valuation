// 常用行业的有限样本，只提供搜索入口和代码，行情始终单独获取。
const samples: Record<string, string> = {
  半导体: '688981中芯国际 002371北方华创 603986兆易创新 688012中微公司 603501豪威集团',
  通信设备: '000063中兴通讯 300308中际旭创 300502新易盛 600487亨通光电',
  化学制药: '600276恒瑞医药 000963华东医药 002422科伦药业 600196复星医药',
  银行: '600000浦发银行 600036招商银行 601398工商银行 000001平安银行 601939建设银行',
  白酒: '600519贵州茅台 000858五粮液 000568泸州老窖 600809山西汾酒',
  光伏设备: '601012隆基绿能 300274阳光电源 688599天合光能 600438通威股份',
  电池: '300750宁德时代 300014亿纬锂能 002074国轩高科',
  证券: '600030中信证券 300059东方财富 601688华泰证券',
  软件开发: '600570恒生电子 002230科大讯飞 688111金山办公 300033同花顺',
  消费电子: '002475立讯精密 002241歌尔股份 300433蓝思科技',
  汽车整车: '002594比亚迪 601633长城汽车 600104上汽集团 600733北汽蓝谷',
  医疗器械: '300760迈瑞医疗 002223鱼跃医疗 688271联影医疗',
  保险: '601318中国平安 601601中国太保 601628中国人寿',
  机器人: '300124汇川技术 002747埃斯顿 300024机器人',
  人工智能: '688256寒武纪 002230科大讯飞 000977浪潮信息',
  新能源: '300750宁德时代 002594比亚迪 601012隆基绿能 300274阳光电源',
  有色金属: '601899紫金矿业 603993洛阳钼业 600362江西铜业',
  房地产: '600048保利发展 000002万科A 001979招商蛇口',
}

export type Board = { name: string; code: string; changePercent: number | null; remote?: string }
export const defaults = ['半导体','通信设备','化学制药']
export function sampleStocks(name: string) {
  const value = Object.prototype.hasOwnProperty.call(samples,name) ? samples[name] : ''
  return value ? value.split(' ').map(s => ({ code:s.slice(0,6), name:s.slice(6) })) : []
}
export function catalog(live: Board[] = []): Board[] {
  const map = new Map<string,Board>()
  for (const name of Object.keys(samples)) map.set(name,{code:name,name,changePercent:null})
  for (const b of live) map.set(b.name,{...b, code:b.name,remote:b.code})
  return [...map.values()]
}
export function localStocks(query: string) {
  const q = query.trim().toLowerCase()
  const found = Object.keys(samples).flatMap(sampleStocks).filter(x => (x.code+x.name).toLowerCase().includes(q))
  return [...new Map(found.map(x=>[x.code,x])).values()]
}

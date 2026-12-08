import {createApp} from '../../src/server/app';
import {config} from '../../src/server/config';

export async function roundServer(){
 const url='http://localhost:3102';
 const app=createApp(config({PUBLIC_ORIGIN:url,PORT:'3102',NODE_ENV:'test'}));
 await new Promise<void>(resolve=>app.http.listen(3102,resolve));
 return {url,rooms:app.rooms,close:()=>app.close()};
}

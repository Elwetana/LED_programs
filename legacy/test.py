import re
import sys


def write():
    s = 'XMAS__0=FF00FF&XMAS__1=102801&XMAS__2=3A0800&XMAS__3=DD992C&XMAS__4=0F001B&XMAS__5=000B22&XMAS__6=05344a&XMAS__9=080011&XMAS__10=1a3c80&XMAS__11=0d1e40&'

    aa = s[0:-1].split("&")
    d = {}
    for a in aa:
        name_n, col = a.split("=")
        name, n = name_n.split("__")
        if name not in d:
            d[name] = {}
        d[name][int(n)] = col

    #print(d)
    out_lines = []
    with open("d:\\code\\C++\\filter_test\\LED_controller\\config", "r") as fc:
        ll = fc.readlines()

    i = 0
    while ll[i][0] == ";" or ll[i][0] == "#":  # skip comments in beginning of file
        out_lines.append(ll[i])
        i += 1
    while i < len(ll):
        name = ll[i][0:ll[i].index(" ")]
        out_lines.append(ll[i])
        i += 1
        if len(ll[i]) > 0 and ll[i][0] == "#":  # we will update the next line
            if name not in d:
                print("name not found %s" % name)
                sys.exit(-1)
            out_lines.append(ll[i])
            i += 1

            #this is the line we shall update
            colors = re.split(" +", ll[i].strip())
            j = 0
            n = 0
            line = ""
            while True:
                if n not in d[name]:
                    print("n %i not found" % n)
                    sys.exit(-1)
                line += "0x" + d[name][n]
                if j == len(colors) - 1:
                    break
                grad_len = int(colors[j + 1])
                line += " %s " % grad_len
                if grad_len == 0:
                    n += 1
                elif grad_len == 1:
                    n += 1
                elif j + 3 == len(colors):
                    n += grad_len - 1
                elif int(colors[j + 3]) == 0:
                    n += grad_len - 1
                else:
                    n += grad_len
                j += 2
            print(line)
            out_lines.append(line + "\n")
            i += 1
        elif len(ll[i]) > 0 and ll[i][0] == ";":  # this is commented config line, we want to skip
            out_lines.append(ll[i])
            i += 1
            out_lines.append(ll[i])
            i += 1
        else:
            out_lines.append(ll[i])
            i += 1

    with open("d:\\code\\C++\\filter_test\\LED_controller\\config2", "w") as fc2:
        fc2.writelines(out_lines)

def read():
    if not "d:\\code\\C++\\filter_test\\LED_controller\\config": #os.path.exists(self.server.config_path):
        return {"error": "config file not found"}
    d = {}
    with open("d:\\code\\C++\\filter_test\\LED_controller\\config", "r") as fc:
        ll = fc.readlines()
    i = 0
    while ll[i][0] == ";" or ll[i][0] == "#":  # skip comments in beginning of file
        i += 1
    while i < len(ll):
        name = ll[i][0:ll[i].index(" ")]
        i += 1
        if len(ll[i]) > 0 and ll[i][0] == "#":  # this is commented config line, we want to put it in dictionary
            d[name] = {}
            color_comments = ll[i][1:].strip().split('-')
            for cc in color_comments:
                if ':' not in cc:
                    print("ERROR in comment %s." % cc)
                    continue
                ii = cc.index(":")
                n = int(cc[0:ii])
                c = cc[cc.index(":") + 1:]
                d[name][n] = {"comment": c}
            i += 1
            colors = re.split(" +", ll[i].strip())
            j = 0
            n = 0
            while True:
                if n not in d[name]:
                    d[name][n] = {}
                d[name][n]["color"] = colors[j]
                if j == len(colors) - 1:
                    break
                grad_len = int(colors[j + 1])
                if grad_len == 0:
                    n += 1
                elif grad_len == 1:
                    n += 1
                elif j + 3 == len(colors):
                    n += grad_len - 1
                elif int(colors[j + 3]) == 0:
                    n += grad_len - 1
                else:
                    n += grad_len
                j += 2
        elif len(ll[i]) > 0 and ll[i][0] == ";":  # this is commented config line, we want to skip
            i += 1
        i += 1
    return d

dd = read()
print(dd)